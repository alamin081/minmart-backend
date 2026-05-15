import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { WarehouseStock } from './entities/inventory.entity';
import { StockMovement } from './entities/stock-movement.entity';
import { InventoryBatch } from './entities/inventory-batch.entity';
import { ProductVariant } from '../products/entities/product-variant.entity';
import { Product } from '../products/entities/product.entity';
import {
  CreateInventoryDto,
  RestockDto,
  ReserveStockDto,
  ConfirmStockDto,
  ReleaseStockDto,
} from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';

// Keep old name as alias for backward compat imports
export { WarehouseStock as Inventory } from './entities/inventory.entity';

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    @InjectRepository(WarehouseStock)
    private readonly stockRepo: Repository<WarehouseStock>,
    @InjectRepository(StockMovement)
    private readonly movementRepo: Repository<StockMovement>,
    @InjectRepository(InventoryBatch)
    private readonly batchRepo: Repository<InventoryBatch>,
    @InjectRepository(ProductVariant)
    private readonly variantRepo: Repository<ProductVariant>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // RESTOCK — Add stock to a variant in a warehouse
  // ═══════════════════════════════════════════════════════════════

  async restock(dto: RestockDto, userId?: number): Promise<WarehouseStock> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Validate variant exists
      const variant = await queryRunner.manager.findOne(ProductVariant, {
        where: { id: dto.variant_id },
        relations: ['product'],
      });
      if (!variant) throw new NotFoundException(`Variant ID ${dto.variant_id} not found`);

      // Lock the row (or create if not exists)
      let stock = await queryRunner.manager
        .createQueryBuilder(WarehouseStock, 'ws')
        .setLock('pessimistic_write')
        .where('ws.variant_id = :vid AND ws.warehouse_id = :wid', {
          vid: dto.variant_id,
          wid: dto.warehouse_id,
        })
        .getOne();

      const stockBefore = stock?.stock ?? 0;
      const reservedBefore = stock?.reserved_stock ?? 0;

      if (!stock) {
        // Create new warehouse stock entry
        stock = queryRunner.manager.create(WarehouseStock, {
          variant: { id: dto.variant_id } as any,
          warehouse: { id: dto.warehouse_id } as any,
          product: variant.product ? { id: variant.product.id } as any : undefined,
          stock: dto.quantity,
          reserved_stock: 0,
          low_stock_threshold: 10,
          status: 'IN_STOCK',
        });
      } else {
        stock.stock += dto.quantity;
        stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);
      }

      const saved = await queryRunner.manager.save(WarehouseStock, stock);

      // Audit log
      await this.logMovement(queryRunner, {
        variant_id: dto.variant_id,
        warehouse_id: dto.warehouse_id,
        type: 'RESTOCK',
        quantity: dto.quantity,
        stock_before: stockBefore,
        stock_after: saved.stock,
        reserved_before: reservedBefore,
        reserved_after: saved.reserved_stock,
        reference_type: dto.reference_type,
        reference_id: dto.reference_id,
        notes: dto.notes,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      this.logger.log(`Restocked variant ${dto.variant_id} in warehouse ${dto.warehouse_id}: +${dto.quantity}`);
      this.eventEmitter.emit('inventory.restocked', {
        variantId: dto.variant_id,
        warehouseId: dto.warehouse_id,
        quantity: dto.quantity,
      });

      return saved;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // RESERVE — Lock stock for an order (pessimistic locking)
  // ═══════════════════════════════════════════════════════════════

  async reserveVariantStock(dto: ReserveStockDto, userId?: number): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Find warehouse stock with pessimistic lock
      const qb = queryRunner.manager
        .createQueryBuilder(WarehouseStock, 'ws')
        .setLock('pessimistic_write')
        .where('ws.variant_id = :vid', { vid: dto.variant_id })
        .andWhere('(ws.stock - ws.reserved_stock) >= :qty', { qty: dto.quantity });

      if (dto.warehouse_id) {
        qb.andWhere('ws.warehouse_id = :wid', { wid: dto.warehouse_id });
      }

      // Order by available stock descending — pick warehouse with most stock
      qb.orderBy('(ws.stock - ws.reserved_stock)', 'DESC');

      const stock = await qb.getOne();

      if (!stock) {
        throw new BadRequestException(
          `Insufficient stock for variant ${dto.variant_id}. Requested: ${dto.quantity}`,
        );
      }

      const reservedBefore = stock.reserved_stock;
      stock.reserved_stock += dto.quantity;
      stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);

      await queryRunner.manager.save(WarehouseStock, stock);

      // Audit log
      await this.logMovement(queryRunner, {
        variant_id: dto.variant_id,
        warehouse_id: stock.warehouse?.id ?? null,
        type: 'RESERVE',
        quantity: dto.quantity,
        stock_before: stock.stock,
        stock_after: stock.stock,
        reserved_before: reservedBefore,
        reserved_after: stock.reserved_stock,
        reference_type: dto.reference_type,
        reference_id: dto.reference_id,
        notes: undefined,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      // Low stock alert
      const available = stock.stock - stock.reserved_stock;
      if (available <= stock.low_stock_threshold) {
        this.eventEmitter.emit('inventory.low_stock', {
          variantId: dto.variant_id,
          warehouseId: stock.warehouse?.id,
          currentStock: available,
          threshold: stock.low_stock_threshold,
        });
      }

      this.logger.log(`Reserved ${dto.quantity} of variant ${dto.variant_id}`);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // CONFIRM — Deduct stock after order delivery
  // ═══════════════════════════════════════════════════════════════

  async confirmVariantStock(dto: ConfirmStockDto, userId?: number): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const qb = queryRunner.manager
        .createQueryBuilder(WarehouseStock, 'ws')
        .setLock('pessimistic_write')
        .where('ws.variant_id = :vid', { vid: dto.variant_id })
        .andWhere('ws.reserved_stock >= :qty', { qty: dto.quantity });

      if (dto.warehouse_id) {
        qb.andWhere('ws.warehouse_id = :wid', { wid: dto.warehouse_id });
      }

      const stock = await qb.getOne();

      if (!stock) {
        throw new BadRequestException(
          `Cannot confirm deduction for variant ${dto.variant_id}: insufficient reserved stock`,
        );
      }

      const stockBefore = stock.stock;
      const reservedBefore = stock.reserved_stock;

      stock.stock = Math.max(stock.stock - dto.quantity, 0);
      stock.reserved_stock = Math.max(stock.reserved_stock - dto.quantity, 0);
      stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);

      await queryRunner.manager.save(WarehouseStock, stock);

      await this.logMovement(queryRunner, {
        variant_id: dto.variant_id,
        warehouse_id: stock.warehouse?.id ?? null,
        type: 'CONFIRM',
        quantity: dto.quantity,
        stock_before: stockBefore,
        stock_after: stock.stock,
        reserved_before: reservedBefore,
        reserved_after: stock.reserved_stock,
        reference_type: dto.reference_type,
        reference_id: dto.reference_id,
        notes: undefined,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      this.eventEmitter.emit('inventory.updated', {
        variantId: dto.variant_id,
        action: 'confirmed',
        quantity: dto.quantity,
      });
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // RELEASE — Unlock reserved stock (order cancelled)
  // ═══════════════════════════════════════════════════════════════

  async releaseVariantStock(dto: ReleaseStockDto, userId?: number): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const qb = queryRunner.manager
        .createQueryBuilder(WarehouseStock, 'ws')
        .setLock('pessimistic_write')
        .where('ws.variant_id = :vid', { vid: dto.variant_id });

      if (dto.warehouse_id) {
        qb.andWhere('ws.warehouse_id = :wid', { wid: dto.warehouse_id });
      }

      const stock = await qb.getOne();

      if (!stock) {
        this.logger.warn(`No stock row found for variant ${dto.variant_id} during release — skipping`);
        await queryRunner.commitTransaction();
        return;
      }

      const reservedBefore = stock.reserved_stock;
      stock.reserved_stock = Math.max(stock.reserved_stock - dto.quantity, 0);
      stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);

      await queryRunner.manager.save(WarehouseStock, stock);

      await this.logMovement(queryRunner, {
        variant_id: dto.variant_id,
        warehouse_id: stock.warehouse?.id ?? null,
        type: 'RELEASE',
        quantity: dto.quantity,
        stock_before: stock.stock,
        stock_after: stock.stock,
        reserved_before: reservedBefore,
        reserved_after: stock.reserved_stock,
        reference_type: dto.reference_type,
        reference_id: dto.reference_id,
        notes: undefined,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      this.eventEmitter.emit('inventory.updated', {
        variantId: dto.variant_id,
        action: 'released',
        quantity: dto.quantity,
      });
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // STOCK QUERY — Variant-level stock summary
  // ═══════════════════════════════════════════════════════════════

  async getVariantStock(variantId: number): Promise<any> {
    const rows = await this.stockRepo.find({
      where: { variant: { id: variantId } },
      relations: ['warehouse'],
    });

    if (!rows.length) {
      return {
        variant_id: variantId,
        total_stock: 0,
        reserved: 0,
        available: 0,
        warehouses: [],
      };
    }

    const totalStock = rows.reduce((sum, r) => sum + r.stock, 0);
    const reserved = rows.reduce((sum, r) => sum + r.reserved_stock, 0);

    return {
      variant_id: variantId,
      total_stock: totalStock,
      reserved,
      available: totalStock - reserved,
      warehouses: rows.map((r) => ({
        warehouse_id: r.warehouse?.id,
        warehouse_name: r.warehouse?.name,
        stock: r.stock,
        reserved: r.reserved_stock,
        available: r.stock - r.reserved_stock,
        status: r.status,
      })),
    };
  }

  async getStockMovements(variantId: number, limit = 50): Promise<StockMovement[]> {
    return this.movementRepo.find({
      where: { variant: { id: variantId } },
      relations: ['warehouse', 'created_by'],
      order: { created_at: 'DESC' },
      take: limit,
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // BACKWARD COMPAT — Legacy product-level methods
  // Orders service calls these with (productId, quantity)
  // ═══════════════════════════════════════════════════════════════

  /**
   * @deprecated Use reserveVariantStock() instead.
   * Kept for backward compat with OrdersService.
   */
  async reserveStock(productId: number, quantity: number): Promise<void> {
    const defaultVariant = await this.findDefaultVariant(productId);
    if (!defaultVariant) {
      throw new BadRequestException(`No variant found for product ${productId}`);
    }
    await this.reserveVariantStock({
      variant_id: defaultVariant.id,
      quantity,
      reference_type: 'order',
    });
  }

  /**
   * @deprecated Use releaseVariantStock() instead.
   */
  async releaseStock(productId: number, quantity: number): Promise<void> {
    const defaultVariant = await this.findDefaultVariant(productId);
    if (!defaultVariant) {
      this.logger.warn(`No variant for product ${productId} during release — skipping`);
      return;
    }
    await this.releaseVariantStock({
      variant_id: defaultVariant.id,
      quantity,
      reference_type: 'order',
    });
  }

  /**
   * @deprecated Use confirmVariantStock() instead.
   */
  async confirmStockDeduction(productId: number, quantity: number): Promise<void> {
    const defaultVariant = await this.findDefaultVariant(productId);
    if (!defaultVariant) {
      this.logger.warn(`No variant for product ${productId} during confirm — skipping`);
      return;
    }
    await this.confirmVariantStock({
      variant_id: defaultVariant.id,
      quantity,
      reference_type: 'order',
    });
  }

  /**
   * @deprecated Legacy create — wraps restock for backward compat
   */
  async create(dto: CreateInventoryDto): Promise<WarehouseStock> {
    const product = await this.productRepo.findOne({
      where: { id: dto.product_id },
      relations: ['variants'],
    });
    if (!product) throw new NotFoundException('Product not found');

    const defaultVariant = product.variants?.find(v => v.is_default) || product.variants?.[0];
    if (!defaultVariant) {
      throw new BadRequestException('Product has no variants — cannot create inventory');
    }

    // Use warehouse 1 as default if none specified
    return this.restock({
      variant_id: defaultVariant.id,
      warehouse_id: dto.store_id || 1,
      quantity: dto.stock,
      notes: 'Legacy inventory creation',
    });
  }

  async findByProduct(productId: number): Promise<WarehouseStock[]> {
    return this.stockRepo.find({
      where: { product: { id: productId } },
      relations: ['variant', 'warehouse'],
    });
  }

  async update(id: number, dto: UpdateInventoryDto): Promise<WarehouseStock> {
    const stock = await this.stockRepo.findOne({ where: { id } });
    if (!stock) throw new NotFoundException('Inventory not found');

    if (dto.stock !== undefined) stock.stock = dto.stock;
    if (dto.reserved_stock !== undefined) stock.reserved_stock = dto.reserved_stock;
    stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);

    return this.stockRepo.save(stock);
  }

  async getAvailableStock(productId: number): Promise<number> {
    const rows = await this.stockRepo.find({
      where: { product: { id: productId } },
    });
    if (!rows.length) return 0;
    return rows.reduce((sum, r) => sum + Math.max(r.stock - r.reserved_stock, 0), 0);
  }

  // ═══════════════════════════════════════════════════════════════
  // FIFO BATCH DEDUCTION
  // ═══════════════════════════════════════════════════════════════

  /**
   * FIFO deduction — consumes oldest batches first.
   * Called during order confirmation to deduct from real batches.
   */
  async deductBatchesFIFO(
    variantId: number,
    warehouseId: number | undefined,
    quantity: number,
    referenceType?: string,
    referenceId?: number,
  ): Promise<Array<{ batchId: number; batchNumber: string; deducted: number }>> {
    const qb = this.batchRepo
      .createQueryBuilder('batch')
      .where('batch.variant_id = :vid', { vid: variantId })
      .andWhere('batch.quantity_remaining > 0')
      .andWhere('batch.status = :status', { status: 'ACTIVE' });

    if (warehouseId) {
      qb.andWhere('batch.warehouse_id = :wid', { wid: warehouseId });
    }

    // FIFO: oldest first
    qb.orderBy('batch.created_at', 'ASC');

    const batches = await qb.getMany();
    let remaining = quantity;
    const deductions: Array<{ batchId: number; batchNumber: string; deducted: number }> = [];

    for (const batch of batches) {
      if (remaining <= 0) break;

      const deduct = Math.min(batch.quantity_remaining, remaining);
      batch.quantity_remaining -= deduct;
      if (batch.quantity_remaining === 0) batch.status = 'DEPLETED';

      await this.batchRepo.save(batch);
      remaining -= deduct;
      deductions.push({ batchId: batch.id, batchNumber: batch.batch_number, deducted: deduct });
    }

    if (remaining > 0) {
      this.logger.warn(`FIFO: Could not fully deduct ${quantity} for variant ${variantId}. Short by ${remaining}`);
    }

    return deductions;
  }

  // ─── Batch Queries ──────────────────────────────────────────

  async getBatchesByVariant(variantId: number): Promise<InventoryBatch[]> {
    return this.batchRepo.find({
      where: { variant: { id: variantId } },
      relations: ['warehouse', 'supplier', 'purchase_order'],
      order: { created_at: 'ASC' },
    });
  }

  async getActiveBatches(variantId: number): Promise<InventoryBatch[]> {
    return this.batchRepo.find({
      where: { variant: { id: variantId }, status: 'ACTIVE' },
      relations: ['warehouse', 'supplier'],
      order: { created_at: 'ASC' },
    });
  }

  async getExpiringBatches(daysAhead = 30): Promise<InventoryBatch[]> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() + daysAhead);

    return this.batchRepo
      .createQueryBuilder('batch')
      .leftJoinAndSelect('batch.variant', 'variant')
      .leftJoinAndSelect('batch.warehouse', 'warehouse')
      .where('batch.status = :status', { status: 'ACTIVE' })
      .andWhere('batch.expiry_date IS NOT NULL')
      .andWhere('batch.expiry_date <= :cutoff', { cutoff })
      .orderBy('batch.expiry_date', 'ASC')
      .getMany();
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  private computeStatus(stock: number, reserved: number, threshold: number): string {
    const available = stock - reserved;
    if (available <= 0) return 'OUT_OF_STOCK';
    if (available <= threshold) return 'LOW_STOCK';
    return 'IN_STOCK';
  }

  private async findDefaultVariant(productId: number): Promise<ProductVariant | null> {
    // Try default variant first, then fallback to first variant
    let variant = await this.variantRepo.findOne({
      where: { product: { id: productId }, is_default: true },
    });
    if (!variant) {
      variant = await this.variantRepo.findOne({
        where: { product: { id: productId } },
        order: { sort_order: 'ASC' },
      });
    }
    return variant;
  }

  private async logMovement(
    queryRunner: any,
    data: {
      variant_id: number;
      warehouse_id: number | null;
      type: string;
      quantity: number;
      stock_before: number;
      stock_after: number;
      reserved_before: number;
      reserved_after: number;
      reference_type?: string;
      reference_id?: number;
      notes?: string;
      user_id?: number;
    },
  ): Promise<void> {
    const movement = queryRunner.manager.create(StockMovement, {
      variant: { id: data.variant_id } as any,
      warehouse: data.warehouse_id ? { id: data.warehouse_id } as any : undefined,
      type: data.type,
      quantity: data.quantity,
      stock_before: data.stock_before,
      stock_after: data.stock_after,
      reserved_before: data.reserved_before,
      reserved_after: data.reserved_after,
      reference_type: data.reference_type,
      reference_id: data.reference_id,
      notes: data.notes,
      created_by: data.user_id ? { id: data.user_id } as any : undefined,
    });
    await queryRunner.manager.save(StockMovement, movement);
  }
}
