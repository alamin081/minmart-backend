import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderStatusHistory } from './entities/order-status-history.entity';
import { Product } from '../products/entities/product.entity';
import { ProductVariant } from '../products/entities/product-variant.entity';
import { ProductImage } from '../product-images/entities/product-image.entity';
import { UserAddress } from '../user-addresses/entities/user-address.entity';
import { InventoryService } from '../inventory/inventory.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { OrderStatus, ORDER_STATUS_TRANSITIONS } from '../common/enums/order-status.enum';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { OrderQueryDto, PAYMENT_STATUS_NONE } from './dto/order-query.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';
import { VariantAttributeSnapshot } from './interfaces/order-item-snapshot.interface';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { canAccessOwnedResource, isStaffRole } from '../common/helpers/ownership.helper';
import { toCustomerOrder } from './order-views';
import { resolveSortColumn, ORDER_SORT_COLUMNS } from '../common/helpers/sort.helper';
import {
  dhakaDateStartUtc,
  dhakaDateEndUtcExclusive,
} from '../common/helpers/timezone.helper';

import { CouponsService } from '../coupons/coupons.service';
import { normalizeAndValidateIdempotencyKey } from '../common/idempotency/idempotency.service';

const BD_MOBILE_PHONE_REGEX = /^(?:\+?88)?01[3-9]\d{8}$/;

interface ResolvedShippingSnapshot {
  shipping_address: string;
  shipping_phone: string;
  shipping_email?: string;
}

function appendUniquePart(parts: string[], candidate?: string | null): void {
  const cleaned = candidate?.trim();
  if (!cleaned) return;
  const lower = cleaned.toLowerCase();
  if (parts.some((existing) => existing.toLowerCase().includes(lower))) {
    return;
  }
  parts.push(cleaned);
}

function isIdempotencyUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as {
    code?: string;
    constraint?: string;
    detail?: string;
    driverError?: { code?: string; constraint?: string; detail?: string };
  };
  const code = err.code ?? err.driverError?.code;
  if (code !== '23505') return false;
  const constraint = err.constraint ?? err.driverError?.constraint ?? '';
  const detail = err.detail ?? err.driverError?.detail ?? '';
  return (
    constraint === 'UQ_orders_user_idempotency_key' ||
    detail.includes('idempotency_key')
  );
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    @InjectRepository(OrderItem)
    private readonly orderItemRepo: Repository<OrderItem>,
    @InjectRepository(OrderStatusHistory)
    private readonly statusHistoryRepo: Repository<OrderStatusHistory>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(ProductVariant)
    private readonly variantRepo: Repository<ProductVariant>,
    @InjectRepository(ProductImage)
    private readonly imageRepo: Repository<ProductImage>,
    private readonly inventoryService: InventoryService,
    private readonly eventEmitter: EventEmitter2,
    private readonly couponsService: CouponsService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * Create a new order with COMPLETE snapshot capture.
   * Every field needed for invoices/display is captured at order time.
   */
  async create(userId: number, dto: CreateOrderDto, rawIdempotencyKey?: string): Promise<Order> {
    const idempotencyKey = normalizeAndValidateIdempotencyKey(rawIdempotencyKey);

    // Durable PostgreSQL idempotency backstop: if Redis A restarted or was
    // unavailable, return the already-created order for (user_id, idempotency_key)
    // before reserving stock or opening a new write transaction.
    if (idempotencyKey) {
      const existingOrder = await this.orderRepo.findOne({
        where: { user: { id: userId }, idempotency_key: idempotencyKey },
        relations: ['items'],
      });
      if (existingOrder) {
        this.logger.log(
          `Idempotency DB backstop hit for user ${userId}: returning existing order ${existingOrder.order_number}`,
        );
        return existingOrder;
      }
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let reservedStockItems: { variantId: number; quantity: number }[] = [];

    try {
      // 0. Resolve & validate delivery address snapshot before reserving stock.
      // When address_id is provided, ownership is strictly verified against userId
      // and the immutable text snapshot is captured on the order row.
      const shipping = await this.resolveShippingSnapshot(
        queryRunner.manager,
        userId,
        dto,
      );

      let totalAmount = 0;
      let totalTax = 0;
      const orderItems: Partial<OrderItem>[] = [];

      for (const item of dto.items) {
        // Validate product
        const product = await queryRunner.manager.findOne(Product, {
          where: { id: item.product_id, status: 'ACTIVE' },
          relations: ['images'],
        });
        if (!product) {
          throw new NotFoundException(`Product with ID ${item.product_id} not found or inactive`);
        }

        // Validate variant belongs to product (load attribute_values for snapshot)
        const variant = await queryRunner.manager.findOne(ProductVariant, {
          where: { id: item.variant_id, product: { id: item.product_id } },
          relations: ['attribute_values', 'attribute_values.attribute_value', 'attribute_values.attribute_value.attribute'],
        });
        if (!variant) {
          throw new NotFoundException(
            `Variant ${item.variant_id} not found for product ${item.product_id}`,
          );
        }

        // ── Capture complete snapshot ──
        // Note: variant.price IS already the effective selling price.
        // snapshot.discount_applied records informational MRP savings (compare_at_price - price)
        // on order_items only; it must NOT be subtracted again from totalAmount.
        const snapshot = this.captureItemSnapshot(product, variant, item.quantity);
        totalAmount += snapshot.total_price || 0;
        totalTax += snapshot.tax_amount || 0;

        orderItems.push({
          product,
          variant,
          ...snapshot,
        });
      }

      // 2. Reserve stock for all items
      for (const item of dto.items) {
        await this.inventoryService.reserveVariantStock({
          variantId: item.variant_id,
          quantity: item.quantity,
          referenceType: 'order',
        });
        reservedStockItems.push({ variantId: item.variant_id, quantity: item.quantity });
      }

      // Calculate coupon discount against the selling-price subtotal (totalAmount)
      let couponDiscount = 0;
      if (dto.coupon_code) {
        const validation = await this.couponsService.validate(userId, {
          code: dto.coupon_code,
          order_amount: totalAmount,
        });
        if (validation && validation.valid) {
          couponDiscount = Math.min(Number(validation.discount_amount || 0), totalAmount);
        }
      }

      const deliveryCharge = 0;
      const finalAmount = Math.max(
        0,
        Math.round((totalAmount - couponDiscount + totalTax + deliveryCharge) * 100) / 100,
      );
      const orderNumber = this.generateOrderNumber();

      const orderData = queryRunner.manager.create(Order, {
        order_number: orderNumber,
        user: { id: userId },
        status: OrderStatus.PENDING,
        total_amount: Math.round(totalAmount * 100) / 100,
        // orders.discount_amount stores the actual order-level deduction (couponDiscount)
        // so total_amount - discount_amount + delivery_charge (+ tax) === final_amount.
        // Informational MRP savings remain on order_items.discount_applied & compare_at_price.
        discount_amount: Math.round(couponDiscount * 100) / 100,
        delivery_charge: deliveryCharge,
        final_amount: finalAmount,
        shipping_address: shipping.shipping_address,
        shipping_phone: shipping.shipping_phone,
        shipping_email: shipping.shipping_email,
        payment_method: dto.payment_method || 'COD',
        coupon_code: dto.coupon_code,
        idempotency_key: idempotencyKey,
        notes: dto.notes,
        items: orderItems as OrderItem[],
      });

      const savedOrder = await queryRunner.manager.save(Order, orderData);

      const history = queryRunner.manager.create(OrderStatusHistory, {
        order: savedOrder,
        to_status: OrderStatus.PENDING,
        changed_by: { id: userId },
        note: 'Order created',
      });
      await queryRunner.manager.save(OrderStatusHistory, history);

      await queryRunner.commitTransaction();

      // Record coupon usage outside transaction after commit succeeds
      if (dto.coupon_code) {
        await this.couponsService.recordUsage(dto.coupon_code, userId).catch((err) => {
          this.logger.error(`Failed to record coupon usage for order ${orderNumber}: ${err.message}`);
        });
      }

      this.eventEmitter.emit('order.created', {
        orderId: savedOrder.id,
        orderNumber: savedOrder.order_number,
        userId,
        totalAmount: finalAmount,
      });

      this.logger.log(`Order ${orderNumber} created for user ${userId} with full snapshots`);

      return savedOrder;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      for (const item of reservedStockItems) {
        try {
          await this.inventoryService.releaseVariantStock({
            variantId: item.variantId,
            quantity: item.quantity,
            referenceType: 'order',
          });
        } catch (compensationError) {
          this.logger.error(`Failed to compensate stock for variant ${item.variantId}: ${compensationError.message}`);
        }
      }

      // Concurrent race fallback when Redis A is unavailable: PostgreSQL partial
      // unique index UQ_orders_user_idempotency_key blocks the duplicate insert.
      if (idempotencyKey && isIdempotencyUniqueViolation(error)) {
        const existingOrder = await this.orderRepo.findOne({
          where: { user: { id: userId }, idempotency_key: idempotencyKey },
          relations: ['items'],
        });
        if (existingOrder) {
          this.logger.warn(
            `Recovered from concurrent idempotency race for user ${userId}: returning order ${existingOrder.order_number}`,
          );
          return existingOrder;
        }
        throw new ConflictException('Duplicate order request detected for this Idempotency-Key');
      }

      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Update order status with state machine validation
   */
  async updateStatus(
    orderId: number,
    dto: UpdateOrderStatusDto,
    changedBy: number,
  ): Promise<Order> {
    const order = await this.orderRepo.findOne({
      where: { id: orderId },
      relations: ['items', 'items.variant'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const validTransitions = ORDER_STATUS_TRANSITIONS[order.status];
    if (!validTransitions.includes(dto.status)) {
      throw new BadRequestException(
        `Cannot transition from ${order.status} to ${dto.status}. Valid transitions: ${validTransitions.join(', ')}`,
      );
    }

    const previousStatus = order.status;
    order.status = dto.status;
    await this.orderRepo.save(order);

    await this.logStatusChange(order, previousStatus, dto.status, changedBy, dto.note);

    if (dto.status === OrderStatus.DELIVERED) {
      for (const item of order.items) {
        if (item.variant?.id) {
          await this.inventoryService.confirmVariantStock(
            {
              variantId: item.variant.id,
              quantity: item.quantity,
              referenceType: 'order',
              referenceId: order.id,
            },
            changedBy,
          );
        }
      }
    } else if (dto.status === OrderStatus.CANCELLED) {
      for (const item of order.items) {
        if (item.variant?.id) {
          await this.inventoryService.releaseVariantStock(
            {
              variantId: item.variant.id,
              quantity: item.quantity,
              referenceType: 'order',
              referenceId: order.id,
            },
            changedBy,
          );
        }
      }
    }

    this.eventEmitter.emit('order.status_changed', {
      orderId: order.id,
      orderNumber: order.order_number,
      fromStatus: previousStatus,
      toStatus: dto.status,
    });

    return order;
  }

  /**
   * Cancel order with stock release
   */
  async cancel(orderId: number, requester: JwtPayload, reason?: string): Promise<Order> {
    // Ownership is settled BEFORE the transaction opens, so an
    // unauthorised caller never reaches the stock-release path.
    // A write gets a 403 (actionable for the caller); only a genuinely
    // missing order is a 404.
    const existing = await this.orderRepo.findOne({
      where: { id: orderId },
      relations: ['user'],
    });

    if (!existing) {
      throw new NotFoundException('Order not found');
    }

    if (
      !canAccessOwnedResource({
        requesterId: requester?.sub,
        requesterRole: requester?.role,
        ownerId: existing.user?.id,
      })
    ) {
      this.logger.warn(
        `Blocked order cancel: user ${requester?.sub} (${requester?.role}) tried to cancel order ${orderId}`,
      );
      throw new ForbiddenException('You do not have permission to cancel this order');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let stockReleasedItems: { variantId: number; quantity: number }[] = [];

    try {
      const order = await queryRunner.manager.findOne(Order, {
        where: { id: orderId },
        relations: ['items', 'items.variant', 'user'],
      });

      if (!order) {
        throw new NotFoundException('Order not found');
      }

      const validTransitions = ORDER_STATUS_TRANSITIONS[order.status];
      if (!validTransitions.includes(OrderStatus.CANCELLED)) {
        throw new BadRequestException(`Order cannot be cancelled in ${order.status} status`);
      }

      const previousStatus = order.status;
      order.status = OrderStatus.CANCELLED;
      order.cancelled_reason = reason || 'Cancelled by user';
      await queryRunner.manager.save(Order, order);

      const history = queryRunner.manager.create(OrderStatusHistory, {
        order,
        from_status: previousStatus,
        to_status: OrderStatus.CANCELLED,
        changed_by: { id: requester.sub },
        note: reason || 'Cancelled by user',
      });
      await queryRunner.manager.save(OrderStatusHistory, history);

      await queryRunner.commitTransaction();

      for (const item of order.items) {
        if (item.variant?.id) {
          await this.inventoryService.releaseVariantStock(
            {
              variantId: item.variant.id,
              quantity: item.quantity,
              referenceType: 'order',
              referenceId: order.id,
            },
            requester.sub,
          );
          stockReleasedItems.push({ variantId: item.variant.id, quantity: item.quantity });
        }
      }

      this.eventEmitter.emit('order.cancelled', {
        orderId: order.id,
        orderNumber: order.order_number,
      });

      return order;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      for (const item of stockReleasedItems) {
        try {
          await this.inventoryService.reserveVariantStock({
            variantId: item.variantId,
            quantity: item.quantity,
            referenceType: 'order',
            referenceId: orderId,
          });
        } catch (compensationError) {
          this.logger.error(`Failed to re-reserve stock for variant ${item.variantId} on cancel rollback: ${compensationError.message}`);
        }
      }
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Get all orders (admin) with pagination
   */
  async findAll(query: OrderQueryDto): Promise<PaginatedResult<Order>> {
    const {
      page = 1,
      limit = 20,
      sortBy = 'created_at',
      sortOrder = 'DESC',
      status,
      payment_status: paymentStatus,
      search,
      start_date: startDate,
      end_date: endDate,
      user_id: userId,
    } = query;

    // Only to-one relations are joined here. `order.items` is to-many:
    // joining it alongside skip/take forces TypeORM into a three-query
    // strategy (distinct-ids, then data, then count) to avoid row
    // fan-out. Line items are not shown in the list, so leaving them out
    // keeps this to one data query plus one count query. The detail
    // endpoint still loads them.
    const qb = this.orderRepo
      .createQueryBuilder('order')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.full_name', 'user.phone', 'user.email'])
      .leftJoin('order.payment', 'payment')
      // Deliberately NOT leftJoinAndSelect: gateway_response (jsonb) and
      // gateway_url must never reach the list payload.
      .addSelect([
        'payment.id',
        'payment.status',
        'payment.transaction_id',
        'payment.payment_method',
        'payment.paid_at',
      ]);

    if (status) {
      qb.andWhere('order.status = :status', { status });
    }

    // Powers the customer detail page's order history. Filtering on the
    // FK column rather than the joined alias keeps the predicate on the
    // index over orders.user_id.
    if (userId) {
      qb.andWhere('order.user_id = :userId', { userId });
    }

    // Order Status and Payment Status are independent lifecycles and are
    // filtered independently.
    if (paymentStatus === PAYMENT_STATUS_NONE) {
      // No payments row at all — every COD order. NOT the same as PENDING.
      qb.andWhere('payment.id IS NULL');
    } else if (paymentStatus) {
      // Narrows the LEFT JOIN to rows that have a payment, which is what
      // an explicit status means. Parameterised, never interpolated.
      qb.andWhere('payment.status = :paymentStatus', { paymentStatus });
    }

    if (search) {
      // Bracketed so it ANDs with the other filters as one unit rather
      // than letting the trailing ORs widen them. The order number is
      // matched even when the order has no user, so a guest or
      // anonymised order is still findable by its number.
      qb.andWhere(
        `(order.order_number ILIKE :search
          OR user.full_name ILIKE :search
          OR user.email ILIKE :search
          OR user.phone ILIKE :search)`,
        { search: `%${search}%` },
      );
    }

    // Dates arrive as Asia/Dhaka calendar days and are converted to UTC
    // instants here, because created_at stores UTC. Comparing the raw
    // column against instants keeps the predicate sargable, so the
    // index on orders.created_at is still usable — wrapping the column
    // in AT TIME ZONE would force a sequential scan.
    if (startDate) {
      const from = dhakaDateStartUtc(startDate);
      // The DTO checks the shape; only here do we learn whether it is a
      // real date. Reject rather than silently drop the filter, which
      // would return every order and look like a working search.
      if (!from) {
        throw new BadRequestException('start_date is not a valid calendar date');
      }
      qb.andWhere('order.created_at >= :from', { from });
    }

    if (endDate) {
      // Exclusive upper bound at 00:00 Dhaka the next day, so the whole
      // of end_date is included without relying on 23:59:59 precision.
      const to = dhakaDateEndUtcExclusive(endDate);
      if (!to) {
        throw new BadRequestException('end_date is not a valid calendar date');
      }
      qb.andWhere('order.created_at < :to', { to });
    }

    const sortColumn = resolveSortColumn(ORDER_SORT_COLUMNS, sortBy, 'created_at');
    qb.orderBy(`order.${sortColumn}`, sortOrder);

    // offset/limit, not skip/take. skip/take makes TypeORM run a
    // separate DISTINCT-ids query before the data query whenever any
    // join is present — three statements per page including the count.
    // offset/limit applies LIMIT directly, giving one data query plus
    // one count query. That is only correct because every join above is
    // to-one, so a row can never fan out and no order is duplicated or
    // pushed off the page. Re-adding a to-many join here MUST revert
    // this to skip/take.
    qb.offset((page - 1) * limit).limit(limit);

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Get user's own orders
   */
  async findByUser(userId: number, query: PaginationQueryDto): Promise<PaginatedResult<Order>> {
    const { page = 1, limit = 20, sortOrder = 'DESC' } = query;

    const [data, total] = await this.orderRepo.findAndCount({
      where: { user: { id: userId } },
      relations: ['items', 'items.product', 'items.variant'],
      order: { created_at: sortOrder as 'ASC' | 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Get single order by ID — UNCHECKED.
   *
   * Performs no ownership or role check, so it must never back an HTTP
   * route directly. Internal/system callers only (e.g. notification
   * fan-out). Request-scoped reads go through findOneForRequester().
   */
  async findOne(id: number): Promise<Order> {
    const order = await this.orderRepo.findOne({
      where: { id },
      relations: ['items', 'items.product', 'items.variant', 'user', 'payment', 'status_history', 'status_history.changed_by'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    return order;
  }

  /**
   * Get a single order on behalf of an authenticated requester.
   *
   * The owner and staff get the order. Everyone else gets a 404 rather
   * than a 403: order ids are sequential, so a 403 would confirm that a
   * given order exists and let an attacker count the shop's orders.
   *
   * Staff get the full order; the owner gets toCustomerOrder() (T0, E9):
   * no staff identity in the status history, no raw gateway data.
   */
  async findOneForRequester(id: number, requester: JwtPayload): Promise<Order> {
    const order = await this.findOne(id);

    if (
      !canAccessOwnedResource({
        requesterId: requester?.sub,
        requesterRole: requester?.role,
        ownerId: order.user?.id,
      })
    ) {
      this.logger.warn(
        `Blocked order read: user ${requester?.sub} (${requester?.role}) requested order ${id}`,
      );
      throw new NotFoundException('Order not found');
    }

    return isStaffRole(requester?.role) ? order : toCustomerOrder(order);
  }

  /**
   * Get order by order number
   */
  async findByOrderNumber(orderNumber: string): Promise<Order> {
    const order = await this.orderRepo.findOne({
      where: { order_number: orderNumber },
      relations: ['items', 'items.product', 'items.variant', 'user'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    return order;
  }

  // ─── Private Helpers ──────────────────────────────────────────

  /**
   * Resolves and validates the immutable delivery address snapshot for an order.
   *
   * - If `dto.address_id` is supplied, loads that `UserAddress` strictly scoped
   *   to the authenticated `userId` (non-owners receive 404, never 403) and
   *   captures an immutable string snapshot so later profile/address edits never
   *   mutate historical orders.
   * - Otherwise validates and formats the customer-entered delivery fields.
   */
  private async resolveShippingSnapshot(
    manager: ReturnType<DataSource['createQueryRunner']>['manager'],
    userId: number,
    dto: CreateOrderDto,
  ): Promise<ResolvedShippingSnapshot> {
    const shippingEmail = dto.shipping_email?.trim() || undefined;

    if (dto.address_id !== undefined && dto.address_id !== null) {
      const savedAddress = await manager.findOne(UserAddress, {
        where: { id: dto.address_id, user: { id: userId } },
      });

      if (!savedAddress) {
        this.logger.warn(
          `Blocked order creation: user ${userId} referenced missing or non-owned address ${dto.address_id}`,
        );
        throw new NotFoundException('Delivery address not found');
      }

      const parts: string[] = [];
      appendUniquePart(parts, savedAddress.full_name);
      appendUniquePart(parts, savedAddress.address_line1);
      appendUniquePart(parts, savedAddress.address_line2);
      appendUniquePart(parts, savedAddress.area);
      appendUniquePart(parts, savedAddress.city);
      appendUniquePart(parts, savedAddress.postal_code);

      if (parts.length === 0) {
        appendUniquePart(parts, savedAddress.formatted_address);
      }

      const formattedAddress = parts.join(', ').slice(0, 500).trim();
      if (formattedAddress.length < 5) {
        throw new BadRequestException(
          'Selected saved address is incomplete. Please update it or enter a full delivery address.',
        );
      }

      const resolvedPhone = (dto.shipping_phone?.trim() || savedAddress.phone?.trim() || '');
      if (!resolvedPhone || !BD_MOBILE_PHONE_REGEX.test(resolvedPhone)) {
        throw new BadRequestException(
          'A valid Bangladeshi contact phone number is required for delivery',
        );
      }

      return {
        shipping_address: formattedAddress,
        shipping_phone: resolvedPhone,
        shipping_email: shippingEmail,
      };
    }

    const rawAddress = (dto.shipping_address ?? '').trim();
    if (rawAddress.length < 5) {
      throw new BadRequestException(
        'Delivery address is required and must be at least 5 characters',
      );
    }

    const resolvedPhone = (dto.shipping_phone ?? '').trim();
    if (!resolvedPhone || !BD_MOBILE_PHONE_REGEX.test(resolvedPhone)) {
      throw new BadRequestException('Must be a valid Bangladeshi phone number');
    }

    const parts: string[] = [];
    appendUniquePart(parts, dto.shipping_name);
    parts.push(rawAddress);
    appendUniquePart(parts, dto.shipping_area);
    appendUniquePart(parts, dto.shipping_city);

    return {
      shipping_address: parts.join(', ').slice(0, 500),
      shipping_phone: resolvedPhone,
      shipping_email: shippingEmail,
    };
  }

  /**
   * Captures a COMPLETE snapshot of a line item at order time.
   * This data is immutable — used for invoices and order history forever.
   */
  private captureItemSnapshot(
    product: Product,
    variant: ProductVariant,
    orderQuantity: number,
  ): Partial<OrderItem> {
    const price = Number(variant.price);
    const compareAtPrice = variant.compare_at_price ? Number(variant.compare_at_price) : null;

    // In the new pricing model, price IS the effective selling price
    const unitPrice = price;

    // Discount: difference between compare_at_price (MRP) and selling price
    const discountPerUnit = compareAtPrice && compareAtPrice > price ? (compareAtPrice - price) : 0;
    const discountApplied = discountPerUnit * orderQuantity;

    // Tax: placeholder (0) — plug in tax service later
    const taxAmount = 0;

    // Total for this line item
    const totalPrice = unitPrice * orderQuantity;

    // Primary image URL
    const imageUrl = this.getPrimaryImageUrl(product);

    // Variant attributes snapshot
    const attributes = this.captureVariantAttributes(variant);

    return {
      // Product snapshot
      product_name: product.name,
      product_slug: product.slug || undefined,
      product_image_url: imageUrl || undefined,

      // Variant snapshot
      variant_name: variant.name || undefined,
      variant_sku: variant.sku,
      variant_unit: variant.unit || null,
      variant_quantity: variant.quantity ? Number(variant.quantity) : undefined,
      variant_attributes: attributes,

      // Pricing snapshot
      quantity: orderQuantity,
      unit_price: unitPrice,
      compare_at_price: compareAtPrice ?? undefined,
      discount_applied: discountApplied,
      tax_amount: taxAmount,
      total_price: totalPrice,
    };
  }

  /**
   * Resolves primary image URL for snapshot.
   * Uses the API endpoint format: /api/images/{id}
   */
  private getPrimaryImageUrl(product: Product): string | null {
    if (!product.images || product.images.length === 0) return null;

    // Find primary image (lowest sort_order)
    const sorted = [...product.images].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const primary = sorted[0];

    // If cloud URL exists, prefer it; otherwise use API endpoint
    if (primary.image_url) {
      return primary.image_url;
    }

    return `/api/images/${primary.id}`;
  }

  /**
   * Captures variant attribute key-value pairs for JSONB storage.
   */
  private captureVariantAttributes(variant: ProductVariant): VariantAttributeSnapshot[] {
    if (!variant.attribute_values || variant.attribute_values.length === 0) {
      return [];
    }

    return variant.attribute_values
      .filter(av => av.attribute_value)
      .map(av => ({
        name: av.attribute_value?.attribute?.name || 'Unknown',
        value: av.attribute_value?.value || '',
      }));
  }

  private async logStatusChange(
    order: Order,
    fromStatus: OrderStatus | null,
    toStatus: OrderStatus,
    changedBy: number,
    note?: string,
  ): Promise<void> {
    const history = this.statusHistoryRepo.create({
      order,
      from_status: fromStatus || undefined,
      to_status: toStatus,
      changed_by: { id: changedBy },
      note,
    });
    await this.statusHistoryRepo.save(history);
  }

  private generateOrderNumber(): string {
    const timestamp = Date.now().toString(36).toUpperCase();
    const random = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `MM-${timestamp}-${random}`;
  }
}
