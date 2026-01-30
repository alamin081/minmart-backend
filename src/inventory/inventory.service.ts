// import { Injectable } from '@nestjs/common';

// @Injectable()
// export class InventoryService {}

import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Inventory } from './entities/inventory.entity';
import { Product } from '../products/entities/product.entity';
import { CreateInventoryDto } from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(Inventory)
    private readonly inventoryRepo: Repository<Inventory>,

    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
  ) {}

  // 1️⃣ Add inventory
  async create(dto: CreateInventoryDto): Promise<Inventory> {
    const product = await this.productRepo.findOne({
      where: { id: dto.product_id },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const inventory = this.inventoryRepo.create({
      product,
      store_id: dto.store_id,
      stock: dto.stock,
      reserved_stock: 0,
      status: dto.stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
    });

    return this.inventoryRepo.save(inventory);
  }

  // 2️⃣ Get inventory by product
  findByProduct(productId: number): Promise<Inventory[]> {
    return this.inventoryRepo.find({
      where: { product: { id: productId } },
    });
  }

  // 3️⃣ Reserve stock (Order placed)
  async reserveStock(
    inventoryId: number,
    quantity: number,
  ): Promise<Inventory> {
    const inventory = await this.inventoryRepo.findOne({
      where: { id: inventoryId },
    });

    if (!inventory) {
      throw new NotFoundException('Inventory not found');
    }

    if (inventory.stock - inventory.reserved_stock < quantity) {
      throw new BadRequestException('Not enough stock');
    }

    inventory.reserved_stock += quantity;

    return this.inventoryRepo.save(inventory);
  }

  // 4️⃣ Update inventory
  async update(id: number, dto: UpdateInventoryDto): Promise<Inventory> {
    const inventory = await this.inventoryRepo.findOne({
      where: { id },
    });

    if (!inventory) {
      throw new NotFoundException('Inventory not found');
    }

    Object.assign(inventory, dto);

    if (inventory.stock - inventory.reserved_stock <= 0) {
      inventory.status = 'OUT_OF_STOCK';
    }

    return this.inventoryRepo.save(inventory);
  }
}
