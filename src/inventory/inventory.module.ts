import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { WarehouseStock } from './entities/inventory.entity';
import { StockMovement } from './entities/stock-movement.entity';
import { InventoryBatch } from './entities/inventory-batch.entity';
import { Product } from '../products/entities/product.entity';
import { ProductVariant } from '../products/entities/product-variant.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      WarehouseStock,
      StockMovement,
      InventoryBatch,
      Product,
      ProductVariant,
    ]),
  ],
  controllers: [InventoryController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
