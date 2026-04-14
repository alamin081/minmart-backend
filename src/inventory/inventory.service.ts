import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Inventory } from './entities/inventory.entity';
import { Product } from '../products/entities/product.entity';
import { CreateInventoryDto } from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    @InjectRepository(Inventory)
    private readonly inventoryRepo: Repository<Inventory>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async create(dto: CreateInventoryDto): Promise<Inventory> {
    const product = await this.productRepo.findOne({ where: { id: dto.product_id } });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const inventory = this.inventoryRepo.create({
      product,
      store_id: dto.store_id,
      stock: dto.stock,
      reserved_stock: 0,
      low_stock_threshold: dto.low_stock_threshold || 10,
      status: dto.stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
    });

    return this.inventoryRepo.save(inventory);
  }

  async findByProduct(productId: number): Promise<Inventory[]> {
    return this.inventoryRepo.find({
      where: { product: { id: productId } },
    });
  }

  /**
   * RACE-CONDITION SAFE: Reserve stock using raw SQL with atomic check-and-update
   */
  async reserveStock(productId: number, quantity: number): Promise<void> {
    const result = await this.dataSource.query(
      `UPDATE inventory 
       SET reserved_stock = reserved_stock + $1,
           status = CASE 
             WHEN stock - (reserved_stock + $1) <= 0 THEN 'OUT_OF_STOCK'
             WHEN stock - (reserved_stock + $1) <= low_stock_threshold THEN 'LOW_STOCK'
             ELSE 'IN_STOCK'
           END
       WHERE product_id = $2 
         AND stock - reserved_stock >= $1
       RETURNING id`,
      [quantity, productId],
    );

    if (!result || result.length === 0) {
      throw new BadRequestException(
        `Insufficient stock for product ID ${productId}. Requested: ${quantity}`,
      );
    }

    // Check low stock alert
    const inventory = await this.inventoryRepo.findOne({
      where: { product: { id: productId } },
    });

    if (inventory && inventory.stock - inventory.reserved_stock <= inventory.low_stock_threshold) {
      this.eventEmitter.emit('inventory.low_stock', {
        productId,
        currentStock: inventory.stock - inventory.reserved_stock,
        threshold: inventory.low_stock_threshold,
      });
    }
  }

  /**
   * Release reserved stock (order cancelled)
   */
  async releaseStock(productId: number, quantity: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE inventory 
       SET reserved_stock = GREATEST(reserved_stock - $1, 0),
           status = CASE 
             WHEN stock - GREATEST(reserved_stock - $1, 0) > low_stock_threshold THEN 'IN_STOCK'
             WHEN stock - GREATEST(reserved_stock - $1, 0) > 0 THEN 'LOW_STOCK'
             ELSE 'OUT_OF_STOCK'
           END
       WHERE product_id = $2`,
      [quantity, productId],
    );

    this.eventEmitter.emit('inventory.updated', { productId, action: 'released', quantity });
  }

  /**
   * Confirm stock deduction (order delivered/completed)
   */
  async confirmStockDeduction(productId: number, quantity: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE inventory 
       SET stock = GREATEST(stock - $1, 0),
           reserved_stock = GREATEST(reserved_stock - $1, 0),
           status = CASE 
             WHEN GREATEST(stock - $1, 0) - GREATEST(reserved_stock - $1, 0) <= 0 THEN 'OUT_OF_STOCK'
             WHEN GREATEST(stock - $1, 0) - GREATEST(reserved_stock - $1, 0) <= low_stock_threshold THEN 'LOW_STOCK'
             ELSE 'IN_STOCK'
           END
       WHERE product_id = $2`,
      [quantity, productId],
    );

    this.eventEmitter.emit('inventory.updated', { productId, action: 'confirmed', quantity });
  }

  async update(id: number, dto: UpdateInventoryDto): Promise<Inventory> {
    const inventory = await this.inventoryRepo.findOne({ where: { id } });
    if (!inventory) {
      throw new NotFoundException('Inventory not found');
    }

    Object.assign(inventory, dto);

    const available = inventory.stock - inventory.reserved_stock;
    if (available <= 0) {
      inventory.status = 'OUT_OF_STOCK';
    } else if (available <= inventory.low_stock_threshold) {
      inventory.status = 'LOW_STOCK';
    } else {
      inventory.status = 'IN_STOCK';
    }

    return this.inventoryRepo.save(inventory);
  }

  /**
   * Get available stock for a product
   */
  async getAvailableStock(productId: number): Promise<number> {
    const inventory = await this.inventoryRepo.findOne({
      where: { product: { id: productId } },
    });
    if (!inventory) return 0;
    return Math.max(inventory.stock - inventory.reserved_stock, 0);
  }
}
