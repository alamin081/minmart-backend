// import { Controller } from '@nestjs/common';

// @Controller('inventory')
// export class InventoryController {}

import {
  Controller,
  Post,
  Body,
  Get,
  Param,
  Patch,
  ParseIntPipe,
} from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { CreateInventoryDto } from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';

@Controller('inventory')
export class InventoryController {
  constructor(private readonly service: InventoryService) {}

  // 1️⃣ Add inventory
  @Post()
  create(@Body() dto: CreateInventoryDto) {
    return this.service.create(dto);
  }

  // 2️⃣ Get inventory by product
  @Get('product/:id')
  findByProduct(@Param('id', ParseIntPipe) id: number) {
    return this.service.findByProduct(id);
  }

  // 3️⃣ Update inventory
  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateInventoryDto,
  ) {
    return this.service.update(id, dto);
  }
}
