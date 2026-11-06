import {
  Controller, Post, Body, Get, Param, Patch, ParseIntPipe,
  UseGuards, Request, Query, Res, Header,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiBody } from '@nestjs/swagger';
import { InventoryService } from './inventory.service';
import {
  RestockDto, ReserveStockDto, ConfirmStockDto, ReleaseStockDto,
} from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { Public } from '../common/decorators/public.decorator';
import { ApiStandardErrors } from '../common/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';

@ApiTags('Inventory')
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
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get stock summary statistics (Admin/Manager)' })
  @ApiStandardErrors()
  getStockSummary() {
    return this.service.getStockSummaryStats();
  }

  @Get('stock')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get paginated stock overview (Admin/Manager)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'search', required: false, description: 'Search by product/variant name' })
  @ApiQuery({ name: 'status', required: false, enum: ['IN_STOCK', 'OUT_OF_STOCK', 'LOW_STOCK'] })
  @ApiQuery({ name: 'warehouseId', required: false, example: 1 })
  @ApiQuery({ name: 'categoryId', required: false, example: 5 })
  @ApiQuery({ name: 'sortBy', required: false, example: 'stock' })
  @ApiQuery({ name: 'sortOrder', required: false, enum: ['ASC', 'DESC'] })
  @ApiStandardErrors()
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
      search, status,
      warehouseId: warehouseId ? +warehouseId : undefined,
      categoryId: categoryId ? +categoryId : undefined,
      sortBy, sortOrder,
    });
  }

  @Get('low-stock')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get low stock items (Admin/Manager)' })
  @ApiQuery({ name: 'limit', required: false, example: 5, description: 'Max items to return' })
  @ApiStandardErrors()
  getLowStock(@Query('limit') limit?: number) {
    return this.service.getLowStockItems(limit ? +limit : 5);
  }

  @Post('adjust')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Manual stock adjustment (Admin/Manager)' })
  @ApiBody({ schema: { type: 'object', properties: { variantId: { type: 'number', example: 5 }, warehouseId: { type: 'number', example: 1 }, adjustmentType: { type: 'string', example: 'increase' }, quantity: { type: 'number', example: 10 }, reason: { type: 'string', example: 'Count correction' }, notes: { type: 'string', example: 'Physical count mismatch' } }, required: ['variantId', 'warehouseId', 'adjustmentType', 'quantity', 'reason'] } })
  @ApiStandardErrors()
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
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update low stock threshold for a stock record (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Stock record ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { threshold: { type: 'number', example: 10 } }, required: ['threshold'] } })
  @ApiStandardErrors()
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
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Export stock movements as CSV (Admin/Manager)' })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'referenceType', required: false })
  @ApiQuery({ name: 'dateFrom', required: false, example: '2026-01-01' })
  @ApiQuery({ name: 'dateTo', required: false, example: '2026-12-31' })
  @ApiQuery({ name: 'warehouseId', required: false, example: 1 })
  @ApiStandardErrors()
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
      type, search, referenceType, dateFrom, dateTo,
      warehouseId: warehouseId ? +warehouseId : undefined,
    });
    res!.setHeader('Content-Disposition', `attachment; filename="stock-movements-${new Date().toISOString().slice(0, 10)}.csv"`);
    res!.send(csv);
  }

  @Get('movements')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List all stock movements (Admin/Manager)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'type', required: false, description: 'Movement type filter' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'referenceType', required: false })
  @ApiQuery({ name: 'dateFrom', required: false })
  @ApiQuery({ name: 'dateTo', required: false })
  @ApiQuery({ name: 'warehouseId', required: false })
  @ApiStandardErrors()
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
      type, search, referenceType, dateFrom, dateTo,
      warehouseId: warehouseId ? +warehouseId : undefined,
    });
  }

  @Get('batches/expiring')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get batches expiring within N days (Admin/Manager)' })
  @ApiQuery({ name: 'days', required: false, example: 30, description: 'Days until expiry' })
  @ApiStandardErrors()
  getExpiringBatches(@Query('days') days?: number) {
    return this.service.getExpiringBatches(days || 30);
  }

  @Get('batches')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List all inventory batches (Admin/Manager)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'expiryFilter', required: false })
  @ApiQuery({ name: 'supplierId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'warehouseId', required: false })
  @ApiStandardErrors()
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
      status, expiryFilter,
      supplierId: supplierId ? +supplierId : undefined,
      search,
      warehouseId: warehouseId ? +warehouseId : undefined,
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // LEGACY endpoints (preserved)
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('product/:id')
  @ApiOperation({
    summary: 'Get inventory for a product (public)',
    description: 'Non-staff callers get availability only per row (variant_id, stock, reserved_stock, available, low_stock_threshold, status); warehouse and variant details are staff-only.',
  })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  findByProduct(@Param('id', ParseIntPipe) id: number, @CurrentUser() viewer?: JwtPayload) {
    return this.service.findByProduct(id, viewer);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update inventory record (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Inventory record ID', example: 1 })
  @ApiStandardErrors()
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
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Add stock to a variant in a warehouse (Admin/Manager)' })
  @ApiStandardErrors()
  restock(@Body() dto: RestockDto, @Request() req: any) {
    return this.service.restock(dto, req.user?.id);
  }

  @Post('reserve')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Reserve stock for an order (Admin/Manager)' })
  @ApiStandardErrors()
  reserve(@Body() dto: ReserveStockDto, @Request() req: any) {
    return this.service.reserveVariantStock(dto, req.user?.id);
  }

  @Post('confirm')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Confirm reserved stock after order completion (Admin/Manager)' })
  @ApiStandardErrors()
  confirm(@Body() dto: ConfirmStockDto, @Request() req: any) {
    return this.service.confirmVariantStock(dto, req.user?.id);
  }

  @Post('release')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Release reserved stock (order cancelled) (Admin/Manager)' })
  @ApiStandardErrors()
  release(@Body() dto: ReleaseStockDto, @Request() req: any) {
    return this.service.releaseVariantStock(dto, req.user?.id);
  }

  // ═══════════════════════════════════════════════════════════════
  // Stock queries — variant-level
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('variant/:id')
  @ApiOperation({
    summary: 'Get stock level for a variant (public)',
    description: 'Totals for everyone; the per-warehouse breakdown is returned to staff only (empty list otherwise).',
  })
  @ApiParam({ name: 'id', description: 'Variant ID', example: 5 })
  @ApiStandardErrors()
  getVariantStock(@Param('id', ParseIntPipe) id: number, @CurrentUser() viewer?: JwtPayload) {
    return this.service.getVariantStock(id, viewer);
  }

  @Get('variant/:id/movements')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get stock movements for a variant (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Variant ID', example: 5 })
  @ApiQuery({ name: 'limit', required: false, example: 50 })
  @ApiStandardErrors()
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
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get all batches for a variant (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Variant ID', example: 5 })
  @ApiStandardErrors()
  getBatches(@Param('id', ParseIntPipe) id: number) {
    return this.service.getBatchesByVariant(id);
  }

  @Get('variant/:id/batches/active')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get active (non-expired) batches for a variant (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Variant ID', example: 5 })
  @ApiStandardErrors()
  getActiveBatches(@Param('id', ParseIntPipe) id: number) {
    return this.service.getActiveBatches(id);
  }
}
