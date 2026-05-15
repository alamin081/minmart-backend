import {
  Controller,
  Post,
  Body,
  Get,
  Param,
  Patch,
  ParseIntPipe,
  UseGuards,
  Request,
  Query,
} from '@nestjs/common';
import { InventoryService } from './inventory.service';
import {
  CreateInventoryDto,
  RestockDto,
  ReserveStockDto,
  ConfirmStockDto,
  ReleaseStockDto,
} from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { Public } from '../common/decorators/public.decorator';

@Controller('inventory')
export class InventoryController {
  constructor(private readonly service: InventoryService) {}

  // ─── Legacy endpoints (preserved) ─────────────────────────────

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  create(@Body() dto: CreateInventoryDto) {
    return this.service.create(dto);
  }

  @Get('product/:id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  findByProduct(@Param('id', ParseIntPipe) id: number) {
    return this.service.findByProduct(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateInventoryDto,
  ) {
    return this.service.update(id, dto);
  }

  // ─── NEW: Variant-based inventory operations ──────────────────

  @Post('restock')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  restock(@Body() dto: RestockDto, @Request() req: any) {
    return this.service.restock(dto, req.user?.id);
  }

  @Post('reserve')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  reserve(@Body() dto: ReserveStockDto, @Request() req: any) {
    return this.service.reserveVariantStock(dto, req.user?.id);
  }

  @Post('confirm')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  confirm(@Body() dto: ConfirmStockDto, @Request() req: any) {
    return this.service.confirmVariantStock(dto, req.user?.id);
  }

  @Post('release')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  release(@Body() dto: ReleaseStockDto, @Request() req: any) {
    return this.service.releaseVariantStock(dto, req.user?.id);
  }

  // ─── Stock queries ────────────────────────────────────────────

  @Public()
  @Get('variant/:id')
  getVariantStock(@Param('id', ParseIntPipe) id: number) {
    return this.service.getVariantStock(id);
  }

  @Get('variant/:id/movements')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getMovements(
    @Param('id', ParseIntPipe) id: number,
    @Query('limit') limit?: number,
  ) {
    return this.service.getStockMovements(id, limit || 50);
  }

  // ─── Batch queries ─────────────────────────────────────────────

  @Get('variant/:id/batches')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getBatches(@Param('id', ParseIntPipe) id: number) {
    return this.service.getBatchesByVariant(id);
  }

  @Get('variant/:id/batches/active')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getActiveBatches(@Param('id', ParseIntPipe) id: number) {
    return this.service.getActiveBatches(id);
  }

  @Get('batches/expiring')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getExpiringBatches(@Query('days') days?: number) {
    return this.service.getExpiringBatches(days || 30);
  }
}
