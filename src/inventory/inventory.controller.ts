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
  Res,
  Header,
} from '@nestjs/common';
import { Response } from 'express';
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

  // ═══════════════════════════════════════════════════════════════
  // ADMIN DASHBOARD — Global paginated queries
  // IMPORTANT: Static routes MUST come before parametric routes
  // ═══════════════════════════════════════════════════════════════

  @Get('stock/summary')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getStockSummary() {
    return this.service.getStockSummaryStats();
  }

  @Get('stock')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getStockOverview(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('warehouseId') warehouseId?: number,
    @Query('categoryId') categoryId?: number,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: 'ASC' | 'DESC',
  ) {
    return this.service.getStockOverview({
      page: page ? +page : undefined,
      limit: limit ? +limit : undefined,
      search,
      status,
      warehouseId: warehouseId ? +warehouseId : undefined,
      categoryId: categoryId ? +categoryId : undefined,
      sortBy,
      sortOrder,
    });
  }

  @Get('low-stock')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getLowStock(@Query('limit') limit?: number) {
    return this.service.getLowStockItems(limit ? +limit : 5);
  }

  @Post('adjust')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  adjustStock(
    @Body() dto: { variantId: number; warehouseId: number; adjustmentType: string; quantity: number; reason: string; notes?: string },
    @Request() req: any,
  ) {
    return this.service.adjustStock(
      {
        variant_id: dto.variantId,
        warehouse_id: dto.warehouseId,
        adjustment_type: dto.adjustmentType,
        quantity: dto.quantity,
        reason: dto.reason,
        notes: dto.notes,
      },
      req.user?.id,
    );
  }

  @Patch('stock/:id/threshold')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  updateThreshold(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { threshold: number },
  ) {
    return this.service.updateStockThreshold(id, dto.threshold);
  }

  @Get('movements/export')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @Header('Content-Type', 'text/csv')
  async exportMovements(
    @Query('type') type?: string,
    @Query('search') search?: string,
    @Query('referenceType') referenceType?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('warehouseId') warehouseId?: number,
    @Res() res?: any,
  ) {
    const csv = await this.service.exportMovementsCSV({
      type,
      search,
      referenceType,
      dateFrom,
      dateTo,
      warehouseId: warehouseId ? +warehouseId : undefined,
    });
    res!.setHeader('Content-Disposition', `attachment; filename="stock-movements-${new Date().toISOString().slice(0, 10)}.csv"`);
    res!.send(csv);
  }

  @Get('movements')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getAllMovements(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('type') type?: string,
    @Query('search') search?: string,
    @Query('referenceType') referenceType?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('warehouseId') warehouseId?: number,
  ) {
    return this.service.getAllMovements({
      page: page ? +page : undefined,
      limit: limit ? +limit : undefined,
      type,
      search,
      referenceType,
      dateFrom,
      dateTo,
      warehouseId: warehouseId ? +warehouseId : undefined,
    });
  }

  @Get('batches/expiring')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getExpiringBatches(@Query('days') days?: number) {
    return this.service.getExpiringBatches(days || 30);
  }

  @Get('batches')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getAllBatches(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('status') status?: string,
    @Query('expiryFilter') expiryFilter?: string,
    @Query('supplierId') supplierId?: number,
    @Query('search') search?: string,
    @Query('warehouseId') warehouseId?: number,
  ) {
    return this.service.getAllBatches({
      page: page ? +page : undefined,
      limit: limit ? +limit : undefined,
      status,
      expiryFilter,
      supplierId: supplierId ? +supplierId : undefined,
      search,
      warehouseId: warehouseId ? +warehouseId : undefined,
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // LEGACY endpoints (preserved)
  // ═══════════════════════════════════════════════════════════════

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

  // ═══════════════════════════════════════════════════════════════
  // Variant-based inventory operations
  // ═══════════════════════════════════════════════════════════════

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

  // ═══════════════════════════════════════════════════════════════
  // Stock queries — variant-level
  // ═══════════════════════════════════════════════════════════════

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

  // ═══════════════════════════════════════════════════════════════
  // Batch queries — variant-level
  // ═══════════════════════════════════════════════════════════════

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
}
