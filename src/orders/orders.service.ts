import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderStatusHistory } from './entities/order-status-history.entity';
import { Product } from '../products/entities/product.entity';
import { InventoryService } from '../inventory/inventory.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { OrderStatus, ORDER_STATUS_TRANSITIONS } from '../common/enums/order-status.enum';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';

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
    private readonly inventoryService: InventoryService,
    private readonly eventEmitter: EventEmitter2,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * Create a new order with stock reservation
   */
  async create(userId: number, dto: CreateOrderDto): Promise<Order> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let reservedStockItems: { productId: number; quantity: number }[] = [];

    try {
      let totalAmount = 0;
      const orderItems: Partial<OrderItem>[] = [];

      for (const item of dto.items) {
        const product = await queryRunner.manager.findOne(Product, {
          where: { id: item.product_id, status: 'ACTIVE' },
        });

        if (!product) {
          throw new NotFoundException(`Product with ID ${item.product_id} not found or inactive`);
        }

        const unitPrice = Number(product.discount_price || product.price);
        const itemTotal = unitPrice * item.quantity;
        totalAmount += itemTotal;

        orderItems.push({
          product,
          product_name: product.name,
          quantity: item.quantity,
          unit_price: unitPrice,
          total_price: itemTotal,
        });
      }

      // 2. Reserve stock for all items
      for (const item of dto.items) {
        await this.inventoryService.reserveStock(item.product_id, item.quantity);
        reservedStockItems.push({ productId: item.product_id, quantity: item.quantity });
      }

      const discountAmount = 0;
      const deliveryCharge = 0;
      const finalAmount = totalAmount - discountAmount + deliveryCharge;
      const orderNumber = this.generateOrderNumber();

      const orderData = queryRunner.manager.create(Order, {
        order_number: orderNumber,
        user: { id: userId } as any,
        status: OrderStatus.PENDING,
        total_amount: totalAmount,
        discount_amount: discountAmount,
        delivery_charge: deliveryCharge,
        final_amount: finalAmount,
        shipping_address: dto.shipping_address,
        shipping_phone: dto.shipping_phone,
        shipping_email: dto.shipping_email,
        payment_method: dto.payment_method || 'COD',
        coupon_code: dto.coupon_code,
        notes: dto.notes,
        items: orderItems as OrderItem[],
      });

      const savedOrder = await queryRunner.manager.save(Order, orderData);

      const history = queryRunner.manager.create(OrderStatusHistory, {
        order: savedOrder,
        to_status: OrderStatus.PENDING,
        changed_by: { id: userId } as any,
        note: 'Order created',
      });
      await queryRunner.manager.save(OrderStatusHistory, history);

      await queryRunner.commitTransaction();

      this.eventEmitter.emit('order.created', {
        orderId: savedOrder.id,
        orderNumber: savedOrder.order_number,
        userId,
        totalAmount: finalAmount,
      });

      this.logger.log(`Order ${orderNumber} created for user ${userId}`);

      return savedOrder;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      // Compensate reserved stock if any
      for (const item of reservedStockItems) {
        try {
          await this.inventoryService.releaseStock(item.productId, item.quantity);
        } catch (compensationError) {
          this.logger.error(`Failed to compensate stock for product ${item.productId}: ${compensationError.message}`);
        }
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
      relations: ['items'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    // Validate status transition
    const validTransitions = ORDER_STATUS_TRANSITIONS[order.status];
    if (!validTransitions.includes(dto.status)) {
      throw new BadRequestException(
        `Cannot transition from ${order.status} to ${dto.status}. Valid transitions: ${validTransitions.join(', ')}`,
      );
    }

    const previousStatus = order.status;
    order.status = dto.status;
    await this.orderRepo.save(order);

    // Log status change
    await this.logStatusChange(order, previousStatus, dto.status, changedBy, dto.note);

    // Handle stock on delivery completion
    if (dto.status === OrderStatus.DELIVERED) {
      for (const item of order.items) {
        await this.inventoryService.confirmStockDeduction(
          item.product.id,
          item.quantity,
        );
      }
    }

    // Emit event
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
  async cancel(orderId: number, userId: number, reason?: string): Promise<Order> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let stockReleasedItems: { productId: number; quantity: number }[] = [];

    try {
      const order = await queryRunner.manager.findOne(Order, {
        where: { id: orderId },
        relations: ['items', 'user'],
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
        changed_by: { id: userId } as any,
        note: reason || 'Cancelled by user',
      });
      await queryRunner.manager.save(OrderStatusHistory, history);

      await queryRunner.commitTransaction();

      // Release reserved stock outside transaction or as part of compensation loop
      for (const item of order.items) {
        await this.inventoryService.releaseStock(item.product.id, item.quantity);
        stockReleasedItems.push({ productId: item.product.id, quantity: item.quantity });
      }

      this.eventEmitter.emit('order.cancelled', {
        orderId: order.id,
        orderNumber: order.order_number,
      });

      return order;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      // Compensate if stock was released prematurely (normally releaseStock shouldn't fail if we do it after returning, but placed here to be safe)
      for (const item of stockReleasedItems) {
        try {
          await this.inventoryService.reserveStock(item.productId, item.quantity);
        } catch (compensationError) {
          this.logger.error(`Failed to re-reserve stock for product ${item.productId} on cancel rollback: ${compensationError.message}`);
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
  async findAll(
    query: PaginationQueryDto & { status?: OrderStatus },
  ): Promise<PaginatedResult<Order>> {
    const { page = 1, limit = 20, sortBy = 'created_at', sortOrder = 'DESC', status } = query;

    const qb = this.orderRepo
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.user', 'user')
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.product', 'product');

    if (status) {
      qb.andWhere('order.status = :status', { status });
    }

    qb.orderBy(`order.${sortBy}`, sortOrder as 'ASC' | 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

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
      relations: ['items', 'items.product'],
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
   * Get single order by ID
   */
  async findOne(id: number): Promise<Order> {
    const order = await this.orderRepo.findOne({
      where: { id },
      relations: ['items', 'items.product', 'user', 'status_history', 'status_history.changed_by'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    return order;
  }

  /**
   * Get order by order number
   */
  async findByOrderNumber(orderNumber: string): Promise<Order> {
    const order = await this.orderRepo.findOne({
      where: { order_number: orderNumber },
      relations: ['items', 'items.product', 'user'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    return order;
  }

  // ─── Private Helpers ──────────────────────────────────────────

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
      changed_by: { id: changedBy } as any,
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
