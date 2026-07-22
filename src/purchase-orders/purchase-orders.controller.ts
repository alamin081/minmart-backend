import { Controller, Get, Post, Patch, Body, Param, ParseIntPipe, Request, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { PurchaseOrdersService } from './purchase-orders.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Purchase Orders')
@ApiBearerAuth('access-token')
@Controller('purchase-orders')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN, Role.MANAGER)
export class PurchaseOrdersController {
  constructor(private readonly service: PurchaseOrdersService) {}

  @Post()
  @ApiOperation({ summary: 'Create a purchase order (Admin/Manager)' })
  @ApiBody({ schema: { type: 'object', properties: { supplier_id: { type: 'number', example: 1 }, items: { type: 'array', items: { type: 'object', properties: { variant_id: { type: 'number' }, quantity: { type: 'number' }, unit_price: { type: 'number' } } } }, notes: { type: 'string' } }, required: ['supplier_id', 'items'] } })
  @ApiStandardErrors()
  create(@Request() req: any, @Body() dto: any) {
    return this.service.create(req.user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all purchase orders' })
  @ApiStandardErrors()
  findAll() { return this.service.findAll(); }

  @Get(':id')
  @ApiOperation({ summary: 'Get purchase order by ID' })
  @ApiParam({ name: 'id', description: 'Purchase order ID', example: 1 })
  @ApiStandardErrors()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOne(id);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update purchase order status' })
  @ApiParam({ name: 'id', description: 'Purchase order ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { status: { type: 'string', example: 'approved' } }, required: ['status'] } })
  @ApiStandardErrors()
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { status: string },
    @Request() req: any,
  ) {
    return this.service.updateStatus(id, dto.status, req.user?.sub);
  }

  // NEW: Receive stock from a purchase order
  @Post(':id/receive')
  @ApiOperation({ summary: 'Receive stock from a purchase order into inventory' })
  @ApiParam({ name: 'id', description: 'Purchase order ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { variant_id: { type: 'number' }, quantity_received: { type: 'number' }, warehouse_id: { type: 'number' } } } } } } })
  @ApiStandardErrors()
  receiveStock(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: any,
    @Request() req: any,
  ) {
    return this.service.receiveStock(id, dto, req.user?.sub);
  }
}
