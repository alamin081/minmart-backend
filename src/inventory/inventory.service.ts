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
  RestockDto,
  ReserveStockDto,
  ConfirmStockDto,
  ReleaseStockDto,
} from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';
import { isStaffRole } from '../common/helpers/ownership.helper';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';

// Keep old name as alias for backward compat imports
export { WarehouseStock as Inventory } from './entities/inventory.entity';

/**
 * One stock row as non-staff callers see it on GET /inventory/product/:id
 * (T0, ACR-008): availability only — no warehouse, no variant details
 * (cost_price), no internal bookkeeping columns.
 */
export interface PublicStockRow {
  id: number;
  variant_id: number | null;
  /** Kept as { id } so web clients reading inv.variant?.id keep working. */
  variant: { id: number } | null;
  stock: number;
  reserved_stock: number;
  available: number;
  low_stock_threshold: number;
  status: string;
}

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

  async restock(dto: RestockDto, userId?: number): Promise<{ movement: any; updatedStock: any }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Validate variant exists
      const variant = await queryRunner.manager.findOne(ProductVariant, {
        where: { id: dto.variantId },
        relations: ['product'],
      });
      if (!variant) throw new NotFoundException(`Variant ID ${dto.variantId} not found`);

      // Lock the row (or create if not exists)
      let stock = await queryRunner.manager
        .createQueryBuilder(WarehouseStock, 'ws')
        .setLock('pessimistic_write')
        .where('ws.variant_id = :vid AND ws.warehouse_id = :wid', {
          vid: dto.variantId,
          wid: dto.warehouseId,
        })
        .getOne();

      const stockBefore = stock?.stock ?? 0;
      const reservedBefore = stock?.reserved_stock ?? 0;

      if (!stock) {
        // Create new warehouse stock entry
        stock = queryRunner.manager.create(WarehouseStock, {
          variant: { id: dto.variantId } as any,
          warehouse: { id: dto.warehouseId } as any,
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

      // Create batch if batch data is provided
      if (dto.batchNumber) {
        const batch = queryRunner.manager.create(InventoryBatch, {
          variant: { id: dto.variantId } as any,
          warehouse: { id: dto.warehouseId } as any,
          supplier: dto.supplierId ? { id: dto.supplierId } as any : undefined,
          batch_number: dto.batchNumber,
          quantity_received: dto.quantity,
          quantity_remaining: dto.quantity,
          manufacturing_date: dto.manufacturingDate ? new Date(dto.manufacturingDate) : undefined,
          expiry_date: dto.expiryDate ? new Date(dto.expiryDate) : undefined,
          status: 'ACTIVE',
        });
        await queryRunner.manager.save(InventoryBatch, batch);
      }

      // Audit log
      await this.logMovement(queryRunner, {
        variant_id: dto.variantId,
        warehouse_id: dto.warehouseId,
        type: 'RESTOCK',
        quantity: dto.quantity,
        stock_before: stockBefore,
        stock_after: saved.stock,
        reserved_before: reservedBefore,
        reserved_after: saved.reserved_stock,
        reference_type: dto.referenceType || (dto.purchaseOrderRef ? 'purchase_order' : 'direct'),
        reference_id: dto.referenceId,
        notes: dto.notes,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      this.logger.log(`Restocked variant ${dto.variantId} in warehouse ${dto.warehouseId}: +${dto.quantity}`);
      this.eventEmitter.emit('inventory.restocked', {
        variantId: dto.variantId,
        warehouseId: dto.warehouseId,
        quantity: dto.quantity,
      });

      // Re-fetch with full relations for response (consistent with adjustStock)
      const updatedStock = await this.stockRepo.findOne({
        where: { id: saved.id },
        relations: ['variant', 'variant.product', 'warehouse'],
      });

      const v = updatedStock?.variant || variant;
      const p = v?.product || ({} as any);

      const movement = {
        type: 'RESTOCK',
        quantity: dto.quantity,
        stock_before: stockBefore,
        stock_after: saved.stock,
        reference_type: dto.referenceType || (dto.purchaseOrderRef ? 'purchase_order' : 'direct'),
        reference_id: dto.referenceId,
        variant: {
          id: v.id,
          name: v.name,
          quantity: v.quantity,
          unit: v.unit,
          unitDisplay: v.name || `${v.quantity || ''} ${(v.unit || '').toUpperCase()}`.trim(),
          sku: v.sku,
          price: v.price,
          product: { id: p.id, name: p.name, primaryImageUrl: null },
        },
      };

      const formattedStock = {
        ...updatedStock,
        variant: movement.variant,
      };

      return { movement, updatedStock: formattedStock };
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
        .where('ws.variant_id = :vid', { vid: dto.variantId })
        .andWhere('(ws.stock - ws.reserved_stock) >= :qty', { qty: dto.quantity });

      if (dto.warehouseId) {
        qb.andWhere('ws.warehouse_id = :wid', { wid: dto.warehouseId });
      }

      // Order by available stock descending — pick warehouse with most stock
      qb.orderBy('(ws.stock - ws.reserved_stock)', 'DESC');

      const stock = await qb.getOne();

      if (!stock) {
        throw new BadRequestException(
          `Insufficient stock for variant ${dto.variantId}. Requested: ${dto.quantity}`,
        );
      }

      const reservedBefore = stock.reserved_stock;
      stock.reserved_stock += dto.quantity;
      stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);

      await queryRunner.manager.save(WarehouseStock, stock);

      // Audit log
      await this.logMovement(queryRunner, {
        variant_id: dto.variantId,
        warehouse_id: stock.warehouse?.id ?? null,
        type: 'RESERVE',
        quantity: dto.quantity,
        stock_before: stock.stock,
        stock_after: stock.stock,
        reserved_before: reservedBefore,
        reserved_after: stock.reserved_stock,
        reference_type: dto.referenceType,
        reference_id: dto.referenceId,
        notes: undefined,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      // Low stock alert
      const available = stock.stock - stock.reserved_stock;
      if (available <= stock.low_stock_threshold) {
        this.eventEmitter.emit('inventory.low_stock', {
          variantId: dto.variantId,
          warehouseId: stock.warehouse?.id,
          currentStock: available,
          threshold: stock.low_stock_threshold,
        });
      }

      this.logger.log(`Reserved ${dto.quantity} of variant ${dto.variantId}`);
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
        .where('ws.variant_id = :vid', { vid: dto.variantId })
        .andWhere('ws.reserved_stock >= :qty', { qty: dto.quantity });

      if (dto.warehouseId) {
        qb.andWhere('ws.warehouse_id = :wid', { wid: dto.warehouseId });
      }

      const stock = await qb.getOne();

      if (!stock) {
        throw new BadRequestException(
          `Cannot confirm deduction for variant ${dto.variantId}: insufficient reserved stock`,
        );
      }

      const stockBefore = stock.stock;
      const reservedBefore = stock.reserved_stock;

      stock.stock = Math.max(stock.stock - dto.quantity, 0);
      stock.reserved_stock = Math.max(stock.reserved_stock - dto.quantity, 0);
      stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);

      await queryRunner.manager.save(WarehouseStock, stock);

      await this.logMovement(queryRunner, {
        variant_id: dto.variantId,
        warehouse_id: stock.warehouse?.id ?? null,
        type: 'CONFIRM',
        quantity: dto.quantity,
        stock_before: stockBefore,
        stock_after: stock.stock,
        reserved_before: reservedBefore,
        reserved_after: stock.reserved_stock,
        reference_type: dto.referenceType,
        reference_id: dto.referenceId,
        notes: undefined,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      this.eventEmitter.emit('inventory.updated', {
        variantId: dto.variantId,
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
        .where('ws.variant_id = :vid', { vid: dto.variantId });

      if (dto.warehouseId) {
        qb.andWhere('ws.warehouse_id = :wid', { wid: dto.warehouseId });
      }

      const stock = await qb.getOne();

      if (!stock) {
        this.logger.warn(`No stock row found for variant ${dto.variantId} during release — skipping`);
        await queryRunner.commitTransaction();
        return;
      }

      const reservedBefore = stock.reserved_stock;
      stock.reserved_stock = Math.max(stock.reserved_stock - dto.quantity, 0);
      stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);

      await queryRunner.manager.save(WarehouseStock, stock);

      await this.logMovement(queryRunner, {
        variant_id: dto.variantId,
        warehouse_id: stock.warehouse?.id ?? null,
        type: 'RELEASE',
        quantity: dto.quantity,
        stock_before: stock.stock,
        stock_after: stock.stock,
        reserved_before: reservedBefore,
        reserved_after: stock.reserved_stock,
        reference_type: dto.referenceType,
        reference_id: dto.referenceId,
        notes: undefined,
        user_id: userId,
      });

      await queryRunner.commitTransaction();

      this.eventEmitter.emit('inventory.updated', {
        variantId: dto.variantId,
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

  /**
   * Stock summary for a variant. The per-warehouse breakdown (warehouse
   * ids, names, per-site stock) is staff-only (T0, ACR-008); other callers
   * get the totals with an empty `warehouses` list.
   */
  async getVariantStock(variantId: number, viewer?: JwtPayload): Promise<any> {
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
      warehouses: !isStaffRole(viewer?.role) ? [] : rows.map((r) => ({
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



  /**
   * Stock rows of a product. Staff get the full rows (variant, warehouse);
   * everyone else gets PublicStockRow (T0, ACR-008).
   */
  async findByProduct(productId: number, viewer?: JwtPayload): Promise<WarehouseStock[] | PublicStockRow[]> {
    const rows = await this.stockRepo.find({
      where: { product: { id: productId } },
      relations: ['variant', 'warehouse'],
    });
    if (isStaffRole(viewer?.role)) return rows;

    return rows.map((r) => ({
      id: r.id,
      variant_id: r.variant?.id ?? null,
      variant: r.variant ? { id: r.variant.id } : null,
      stock: r.stock,
      reserved_stock: r.reserved_stock,
      available: r.stock - r.reserved_stock,
      low_stock_threshold: r.low_stock_threshold,
      status: r.status,
    }));
  }

  async update(id: number, dto: UpdateInventoryDto): Promise<WarehouseStock> {
    const stock = await this.stockRepo.findOne({ where: { id } });
    if (!stock) throw new NotFoundException('Inventory not found');

    if (dto.stock !== undefined) stock.stock = dto.stock;
    if (dto.reservedStock !== undefined) stock.reserved_stock = dto.reservedStock;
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
  // ADMIN DASHBOARD — Paginated global queries
  // ═══════════════════════════════════════════════════════════════

  /**
   * Paginated stock overview across all variants and warehouses.
   * Supports search (product name / SKU), filter by status/warehouse/category, sorting.
   */
  async getStockOverview(filters: {
    page?: number;
    limit?: number;
    search?: string;
    status?: string;
    warehouseId?: number;
    categoryId?: number;
    sortBy?: string;
    sortOrder?: 'ASC' | 'DESC';
  }): Promise<{ data: any[]; meta: { total: number; page: number; limit: number; pages: number } }> {
    const page = Math.max(filters.page || 1, 1);
    const limit = Math.min(Math.max(filters.limit || 25, 1), 1000);
    const offset = (page - 1) * limit;

    const qb = this.variantRepo
      .createQueryBuilder('variant')
      .innerJoin('variant.product', 'product')
      .leftJoin(
        'product.images', 'img',
        'img.id = (SELECT pi.id FROM product_images pi WHERE pi.product_id = product.id ORDER BY pi.sort_order ASC, pi.id ASC LIMIT 1)',
      )
      .leftJoin('product.category', 'category')
      .leftJoin(WarehouseStock, 'ws', 'ws.variant_id = variant.id')
      .leftJoin('ws.warehouse', 'warehouse')
      .where('variant.is_active = :isActive', { isActive: true });

    // Search by product name or variant SKU
    if (filters.search) {
      qb.andWhere(
        '(LOWER(product.name) LIKE :search OR LOWER(variant.sku) LIKE :search OR LOWER(variant.name) LIKE :search)',
        { search: `%${filters.search.toLowerCase()}%` },
      );
    }

    // Filter by stock status
    if (filters.status) {
      if (filters.status === 'OUT_OF_STOCK') {
        qb.andWhere("(ws.status = :status OR ws.status IS NULL)", { status: filters.status });
      } else {
        qb.andWhere('ws.status = :status', { status: filters.status });
      }
    }

    // Filter by warehouse
    if (filters.warehouseId) {
      qb.andWhere('(ws.warehouse_id = :wid OR ws.warehouse_id IS NULL)', { wid: filters.warehouseId });
    }

    // Filter by category
    if (filters.categoryId) {
      qb.andWhere('product.category_id = :cid', { cid: filters.categoryId });
    }

    // Selecting flat raw fields
    qb.select([
      'variant.id AS variant_id',
      'variant.name AS variant_name',
      'variant.sku AS variant_sku',
      'variant.price AS variant_price',
      'variant.quantity AS variant_quantity',
      'variant.unit AS variant_unit',
      
      'product.id AS product_id',
      'product.name AS product_name',
      'product.slug AS product_slug',
      
      'img.id AS img_id',
      'img.image_url AS img_image_url',
      
      'category.id AS category_id',
      'category.name AS category_name',
      
      'ws.id AS stock_id',
      'ws.stock AS stock',
      'ws.reserved_stock AS reserved_stock',
      'ws.low_stock_threshold AS low_stock_threshold',
      'ws.status AS status',
      'ws.version AS version',
      'ws.created_at AS created_at',
      'ws.updated_at AS updated_at',
      
      'warehouse.id AS warehouse_id',
      'warehouse.name AS warehouse_name',
    ]);

    // Sorting
    const sortField = filters.sortBy || 'updated_at';
    const sortOrder = filters.sortOrder || 'DESC';
    const sortMap: Record<string, string> = {
      stock: 'COALESCE(ws.stock, 0)',
      reserved_stock: 'COALESCE(ws.reserved_stock, 0)',
      status: "COALESCE(ws.status, 'OUT_OF_STOCK')",
      updated_at: 'COALESCE(ws.updated_at, variant.created_at)',
      created_at: 'variant.created_at',
      product_name: 'product.name',
      sku: 'variant.sku',
    };
    qb.orderBy(sortMap[sortField] || 'variant.created_at', sortOrder);

    const total = await qb.getCount();
    const rawRows = await qb.offset(offset).limit(limit).getRawMany();

    // Transform to match frontend StockItem shape
    const data = rawRows.map((row) => {
      const primaryImageUrl = row.img_id ? `/product-images/file/${row.img_id}` : null;
      
      return {
        id: row.stock_id || null,
        variantId: row.variant_id,
        warehouseId: row.warehouse_id || 1, // Default to warehouse 1 (KURIL) if not stocked yet
        productId: row.product_id,
        stock: row.stock !== null ? parseInt(row.stock) : 0,
        reservedStock: row.reserved_stock !== null ? parseInt(row.reserved_stock) : 0,
        lowStockThreshold: row.low_stock_threshold !== null ? parseInt(row.low_stock_threshold) : 10,
        status: row.status || 'OUT_OF_STOCK',
        version: row.version !== null ? parseInt(row.version) : 1,
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || null,
        lastMovementAt: null,
        variant: {
          id: row.variant_id,
          name: row.variant_name,
          quantity: row.variant_quantity,
          unit: row.variant_unit,
          unitDisplay: row.variant_name || `${row.variant_quantity || ''} ${(row.variant_unit || '').toUpperCase()}`.trim(),
          sku: row.variant_sku,
          price: row.variant_price,
          product: {
            id: row.product_id,
            name: row.product_name,
            primaryImageUrl,
          },
        },
      };
    });

    return { data, meta: { total, page, limit, pages: Math.ceil(total / limit) } };
  }

  /**
   * Aggregate stock summary stats for dashboard cards.
   */
  async getStockSummaryStats(): Promise<any> {
    const counts = await this.variantRepo
      .createQueryBuilder('variant')
      .innerJoin('variant.product', 'product')
      .leftJoin(WarehouseStock, 'ws', 'ws.variant_id = variant.id')
      .where('variant.is_active = :isActive', { isActive: true })
      .select("COALESCE(ws.status, 'OUT_OF_STOCK')", 'status')
      .addSelect('COUNT(DISTINCT variant.id)', 'count')
      .groupBy("COALESCE(ws.status, 'OUT_OF_STOCK')")
      .getRawMany();

    const statusMap: Record<string, number> = {};
    let totalSkus = 0;
    for (const row of counts) {
      statusMap[row.status] = parseInt(row.count, 10);
      totalSkus += parseInt(row.count, 10);
    }

    // Total stock value = SUM(stock * variant.price) — active variants only
    const valueResult = await this.stockRepo
      .createQueryBuilder('ws')
      .innerJoin('ws.variant', 'variant')
      .innerJoin('variant.product', 'product')
      .where('variant.is_active = :isActive', { isActive: true })
      .select('COALESCE(SUM(ws.stock * variant.price), 0)', 'totalValue')
      .getRawOne();

    const inStockCount = statusMap['IN_STOCK'] || 0;

    return {
      totalSkus,
      inStockCount,
      lowStockCount: statusMap['LOW_STOCK'] || 0,
      outOfStockCount: statusMap['OUT_OF_STOCK'] || 0,
      totalStockValue: parseFloat(valueResult?.totalValue || '0'),
      percentInStock: totalSkus > 0 ? Math.round((inStockCount / totalSkus) * 100) : 0,
    };
  }

  /**
   * Get items with LOW_STOCK or OUT_OF_STOCK status.
   */
  async getLowStockItems(limit = 5): Promise<any[]> {
    const qb = this.variantRepo
      .createQueryBuilder('variant')
      .innerJoin('variant.product', 'product')
      .leftJoin('product.images', 'img', 'img.sort_order = 0')
      .leftJoin(WarehouseStock, 'ws', 'ws.variant_id = variant.id')
      .leftJoin('ws.warehouse', 'warehouse')
      .where('variant.is_active = :isActive', { isActive: true })
      .andWhere("(ws.status IN (:...statuses) OR ws.status IS NULL)", { statuses: ['LOW_STOCK', 'OUT_OF_STOCK'] });

    qb.select([
      'variant.id AS variant_id',
      'variant.name AS variant_name',
      'variant.sku AS variant_sku',
      'variant.price AS variant_price',
      'variant.quantity AS variant_quantity',
      'variant.unit AS variant_unit',
      
      'product.id AS product_id',
      'product.name AS product_name',
      'product.slug AS product_slug',
      
      'img.id AS img_id',
      'img.image_url AS img_image_url',
      
      'ws.id AS stock_id',
      'ws.stock AS stock',
      'ws.reserved_stock AS reserved_stock',
      'ws.low_stock_threshold AS low_stock_threshold',
      'ws.status AS status',
      'ws.version AS version',
      'ws.created_at AS created_at',
      'ws.updated_at AS updated_at',
      
      'warehouse.id AS warehouse_id',
      'warehouse.name AS warehouse_name',
    ]);

    qb.addSelect('COALESCE(ws.stock, 0) - COALESCE(ws.reserved_stock, 0)', 'available_stock')
      .orderBy('available_stock', 'ASC')
      .limit(limit);

    const rawRows = await qb.getRawMany();

    return rawRows.map((row) => {
      const primaryImageUrl = row.img_id ? `/product-images/file/${row.img_id}` : null;
      
      return {
        id: row.stock_id || null,
        variantId: row.variant_id,
        warehouseId: row.warehouse_id || 1,
        productId: row.product_id,
        stock: row.stock !== null ? parseInt(row.stock) : 0,
        reservedStock: row.reserved_stock !== null ? parseInt(row.reserved_stock) : 0,
        lowStockThreshold: row.low_stock_threshold !== null ? parseInt(row.low_stock_threshold) : 10,
        status: row.status || 'OUT_OF_STOCK',
        version: row.version !== null ? parseInt(row.version) : 1,
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || null,
        lastMovementAt: null,
        variant: {
          id: row.variant_id,
          name: row.variant_name,
          quantity: row.variant_quantity,
          unit: row.variant_unit,
          unitDisplay: row.variant_name || `${row.variant_quantity || ''} ${(row.variant_unit || '').toUpperCase()}`.trim(),
          sku: row.variant_sku,
          price: row.variant_price,
          product: {
            id: row.product_id,
            name: row.product_name,
            primaryImageUrl,
          },
        },
      };
    });
  }

  /**
   * Adjust stock — set, add, or remove with movement logging.
   */
  async adjustStock(
    dto: { variant_id: number; warehouse_id: number; adjustment_type: string; quantity: number; reason: string; notes?: string },
    userId?: number,
  ): Promise<{ movement: any; updatedStock: any }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let stock = await queryRunner.manager
        .createQueryBuilder(WarehouseStock, 'ws')
        .setLock('pessimistic_write')
        .leftJoinAndSelect('ws.variant', 'variant')
        .innerJoin('variant.product', 'product')
        .addSelect(['product.id', 'product.name'])
        .where('ws.variant_id = :vid AND ws.warehouse_id = :wid', {
          vid: dto.variant_id,
          wid: dto.warehouse_id,
        })
        .getOne();

      let stockBefore = 0;
      let reservedBefore = 0;

      if (!stock) {
        if (dto.adjustment_type === 'remove') {
          throw new BadRequestException(`Cannot remove stock for variant ${dto.variant_id} in warehouse ${dto.warehouse_id} because no stock entry exists.`);
        }

        const variant = await queryRunner.manager.findOne(ProductVariant, {
          where: { id: dto.variant_id },
          relations: ['product'],
        });
        if (!variant) throw new NotFoundException('Variant not found');

        const initialStock = dto.quantity;
        if (initialStock < 0) throw new BadRequestException('Cannot set stock to negative value');

        stock = queryRunner.manager.create(WarehouseStock, {
          variant: { id: dto.variant_id } as any,
          warehouse: { id: dto.warehouse_id } as any,
          product: variant.product ? { id: variant.product.id } as any : undefined,
          stock: initialStock,
          reserved_stock: 0,
          low_stock_threshold: 10,
          status: this.computeStatus(initialStock, 0, 10),
        });
      } else {
        stockBefore = stock.stock;
        reservedBefore = stock.reserved_stock;

        switch (dto.adjustment_type) {
          case 'set':
            if (dto.quantity < 0) throw new BadRequestException('Cannot set stock to negative value');
            stock.stock = dto.quantity;
            break;
          case 'add':
            stock.stock += dto.quantity;
            break;
          case 'remove':
            if (stock.stock - dto.quantity < 0) throw new BadRequestException('Adjustment would result in negative stock');
            stock.stock -= dto.quantity;
            break;
          default:
            throw new BadRequestException(`Invalid adjustment_type: ${dto.adjustment_type}`);
        }
        stock.status = this.computeStatus(stock.stock, stock.reserved_stock, stock.low_stock_threshold);
      }

      await queryRunner.manager.save(WarehouseStock, stock);

      // Audit log
      const movementData = {
        variant_id: dto.variant_id,
        warehouse_id: dto.warehouse_id,
        type: 'ADJUSTMENT',
        quantity: Math.abs(stock.stock - stockBefore),
        stock_before: stockBefore,
        stock_after: stock.stock,
        reserved_before: reservedBefore,
        reserved_after: stock.reserved_stock,
        reference_type: 'manual',
        notes: `[${dto.reason}] ${dto.notes || ''}`.trim(),
        user_id: userId,
      };
      await this.logMovement(queryRunner, movementData);

      await queryRunner.commitTransaction();

      // Re-fetch for response (with full relations)
      const updatedStock = await this.stockRepo.findOne({
        where: { id: stock.id },
        relations: ['variant', 'variant.product', 'warehouse'],
      });

      const variant = updatedStock?.variant || ({} as any);
      const product = variant?.product || ({} as any);

      const movement = {
        type: 'ADJUSTMENT',
        quantity: Math.abs(stock.stock - stockBefore),
        stock_before: stockBefore,
        stock_after: stock.stock,
      };

      const formattedStock = {
        ...updatedStock,
        variant: {
          id: variant.id,
          name: variant.name,
          quantity: variant.quantity,
          unit: variant.unit,
          unit_display: variant.name || `${variant.quantity || ''} ${(variant.unit || '').toUpperCase()}`.trim(),
          sku: variant.sku,
          price: variant.price,
          product: { id: product.id, name: product.name, primaryImageUrl: null },
        },
      };

      return { movement, updatedStock: formattedStock };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Update low_stock_threshold for a warehouse_stock row.
   */
  async updateStockThreshold(stockId: number, threshold: number): Promise<WarehouseStock> {
    const stock = await this.stockRepo.findOne({ where: { id: stockId }, relations: ['variant', 'variant.product', 'warehouse'] });
    if (!stock) throw new NotFoundException('Stock entry not found');

    stock.low_stock_threshold = threshold;
    stock.status = this.computeStatus(stock.stock, stock.reserved_stock, threshold);

    return this.stockRepo.save(stock);
  }

  /**
   * Paginated global stock movements — full audit trail.
   */
  async getAllMovements(filters: {
    page?: number;
    limit?: number;
    type?: string;
    search?: string;
    referenceType?: string;
    dateFrom?: string;
    dateTo?: string;
    warehouseId?: number;
  }): Promise<{ data: any[]; meta: { total: number; page: number; limit: number; pages: number } }> {
    const page = Math.max(filters.page || 1, 1);
    const limit = Math.min(Math.max(filters.limit || 25, 1), 100);
    const offset = (page - 1) * limit;

    const qb = this.movementRepo
      .createQueryBuilder('m')
      .withDeleted()
      .leftJoinAndSelect('m.variant', 'variant')
      .leftJoin('variant.product', 'product')
      .addSelect(['product.id', 'product.name', 'product.slug'])
      .leftJoin('product.images', 'img', 'img.sort_order = 0')
      .addSelect(['img.id', 'img.image_url'])
      .leftJoinAndSelect('m.warehouse', 'warehouse')
      .leftJoin('m.created_by', 'user')
      .addSelect(['user.id', 'user.full_name']);

    // Filter by type (comma-separated)
    if (filters.type) {
      const types = filters.type.split(',').map((t) => t.trim());
      qb.andWhere('m.type IN (:...types)', { types });
    }

    // Search by product name or variant SKU
    if (filters.search) {
      qb.andWhere(
        '(LOWER(product.name) LIKE :search OR LOWER(variant.sku) LIKE :search)',
        { search: `%${filters.search.toLowerCase()}%` },
      );
    }

    // Filter by reference type
    if (filters.referenceType) {
      qb.andWhere('m.reference_type = :refType', { refType: filters.referenceType });
    }

    // Date range
    if (filters.dateFrom) {
      qb.andWhere('m.created_at >= :dateFrom', { dateFrom: filters.dateFrom });
    }
    if (filters.dateTo) {
      qb.andWhere('m.created_at <= :dateTo', { dateTo: `${filters.dateTo}T23:59:59` });
    }

    // Filter by warehouse
    if (filters.warehouseId) {
      qb.andWhere('m.warehouse_id = :wid', { wid: filters.warehouseId });
    }

    qb.orderBy('m.created_at', 'DESC');

    const [rows, total] = await qb.skip(offset).take(limit).getManyAndCount();

    const data = rows.map((m) => {
      const variant = m.variant || ({} as any);
      const product = variant.product || ({} as any);
      const primaryImage = product.images?.[0];
      return {
        id: m.id,
        variant_id: variant.id,
        warehouse_id: m.warehouse?.id,
        type: m.type,
        quantity: m.quantity,
        stock_before: m.stock_before,
        stock_after: m.stock_after,
        reserved_before: m.reserved_before,
        reserved_after: m.reserved_after,
        reference_type: m.reference_type,
        reference_id: m.reference_id,
        notes: m.notes,
        created_by: m.created_by?.id,
        created_at: m.created_at,
        variant: {
          id: variant.id,
          name: variant.name,
          quantity: variant.quantity,
          unit: variant.unit,
          unit_display: variant.name || `${variant.quantity || ''} ${(variant.unit || '').toUpperCase()}`.trim(),
          sku: variant.sku,
          price: variant.price,
          product: {
            id: product.id,
            name: product.name,
            primaryImageUrl: primaryImage?.id ? `/product-images/file/${primaryImage.id}` : null,
          },
        },
        createdByUser: m.created_by ? { id: m.created_by.id, name: (m.created_by as any).full_name || 'Unknown' } : null,
      };
    });

    return { data, meta: { total, page, limit, pages: Math.ceil(total / limit) } };
  }

  /**
   * Export stock movements as CSV string.
   */
  async exportMovementsCSV(filters: {
    type?: string;
    search?: string;
    referenceType?: string;
    dateFrom?: string;
    dateTo?: string;
    warehouseId?: number;
  }): Promise<string> {
    // Re-use getAllMovements without pagination
    const result = await this.getAllMovements({ ...filters, page: 1, limit: 10000 });
    const rows = result.data;

    const headers = ['ID', 'Date', 'Type', 'Product', 'SKU', 'Quantity', 'Stock Before', 'Stock After', 'Reserved Before', 'Reserved After', 'Reference', 'Notes', 'User'];
    const csvRows = rows.map((m: any) => [
      m.id,
      new Date(m.created_at).toISOString(),
      m.type,
      `"${(m.variant?.product?.name || '').replace(/"/g, '""')}"`,
      m.variant?.sku || '',
      m.quantity,
      m.stock_before ?? '',
      m.stock_after ?? '',
      m.reserved_before ?? '',
      m.reserved_after ?? '',
      m.reference_type ? `${m.reference_type}#${m.reference_id || ''}` : '',
      `"${(m.notes || '').replace(/"/g, '""')}"`,
      m.createdByUser?.name || '',
    ].join(','));

    return [headers.join(','), ...csvRows].join('\n');
  }

  /**
   * Paginated global inventory batches with expiry filtering.
   */
  async getAllBatches(filters: {
    page?: number;
    limit?: number;
    status?: string;
    expiryFilter?: string;
    supplierId?: number;
    search?: string;
    warehouseId?: number;
  }): Promise<{ data: any[]; meta: { total: number; page: number; limit: number; pages: number } }> {
    const page = Math.max(filters.page || 1, 1);
    const limit = Math.min(Math.max(filters.limit || 25, 1), 100);
    const offset = (page - 1) * limit;

    const qb = this.batchRepo
      .createQueryBuilder('b')
      .leftJoinAndSelect('b.variant', 'variant')
      .innerJoin('variant.product', 'product')
      .addSelect(['product.id', 'product.name', 'product.slug'])
      .leftJoinAndSelect('b.warehouse', 'warehouse')
      .leftJoinAndSelect('b.supplier', 'supplier')
      .leftJoin('b.purchase_order', 'po')
      .addSelect(['po.id', 'po.po_number']);

    // Filter by batch status
    if (filters.status) {
      qb.andWhere('b.status = :status', { status: filters.status });
    }

    // Expiry filter
    const now = new Date();
    if (filters.expiryFilter === 'expired') {
      qb.andWhere('b.expiry_date IS NOT NULL AND b.expiry_date < :now', { now });
    } else if (filters.expiryFilter === 'within7') {
      const in7 = new Date();
      in7.setDate(in7.getDate() + 7);
      qb.andWhere('b.expiry_date IS NOT NULL AND b.expiry_date >= :now AND b.expiry_date <= :in7', { now, in7 });
    } else if (filters.expiryFilter === 'within30') {
      const in30 = new Date();
      in30.setDate(in30.getDate() + 30);
      qb.andWhere('b.expiry_date IS NOT NULL AND b.expiry_date >= :now AND b.expiry_date <= :in30', { now, in30 });
    } else if (filters.expiryFilter === 'noExpiry') {
      qb.andWhere('b.expiry_date IS NULL');
    }

    // Search by batch number or product name
    if (filters.search) {
      qb.andWhere(
        '(LOWER(b.batch_number) LIKE :search OR LOWER(product.name) LIKE :search)',
        { search: `%${filters.search.toLowerCase()}%` },
      );
    }

    // Filter by supplier
    if (filters.supplierId) {
      qb.andWhere('b.supplier_id = :sid', { sid: filters.supplierId });
    }

    // Filter by warehouse
    if (filters.warehouseId) {
      qb.andWhere('b.warehouse_id = :wid', { wid: filters.warehouseId });
    }

    qb.orderBy('b.created_at', 'DESC');

    const [rows, total] = await qb.skip(offset).take(limit).getManyAndCount();

    const data = rows.map((b) => {
      const variant = b.variant || ({} as any);
      const product = variant.product || ({} as any);
      return {
        id: b.id,
        variant_id: variant.id,
        warehouse_id: b.warehouse?.id,
        supplier_id: b.supplier?.id ?? null,
        purchase_order_id: (b.purchase_order as any)?.id ?? null,
        batch_number: b.batch_number,
        quantity_received: b.quantity_received,
        quantity_remaining: b.quantity_remaining,
        expiry_date: b.expiry_date,
        manufacturing_date: b.manufacturing_date,
        status: b.status,
        created_at: b.created_at,
        variant: {
          id: variant.id,
          name: variant.name,
          quantity: variant.quantity,
          unit: variant.unit,
          unit_display: variant.name || `${variant.quantity || ''} ${(variant.unit || '').toUpperCase()}`.trim(),
          sku: variant.sku,
          price: variant.price,
          product: {
            id: product.id,
            name: product.name,
            primaryImageUrl: null,
          },
        },
        supplier: b.supplier ? { id: b.supplier.id, name: b.supplier.name } : null,
        purchaseOrderNumber: (b.purchase_order as any)?.po_number ?? null,
      };
    });

    return { data, meta: { total, page, limit, pages: Math.ceil(total / limit) } };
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
