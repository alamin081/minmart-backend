import { Controller, Get, Post, Patch, Delete, Body, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { WarehousesService } from './warehouses.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Warehouses')
@ApiBearerAuth('access-token')
@Controller('warehouses')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
export class WarehousesController {
  constructor(private readonly service: WarehousesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a warehouse (Admin)' })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string', example: 'Central Warehouse' }, address: { type: 'string', example: 'Mirpur, Dhaka' }, is_active: { type: 'boolean', example: true } }, required: ['name'] } })
  @ApiStandardErrors()
  create(@Body() dto: any) { return this.service.create(dto); }

  @Get()
  @ApiOperation({ summary: 'List all warehouses (Admin)' })
  @ApiStandardErrors()
  findAll() { return this.service.findAll(); }

  @Get(':id')
  @ApiOperation({ summary: 'Get warehouse by ID (Admin)' })
  @ApiParam({ name: 'id', description: 'Warehouse ID', example: 1 })
  @ApiStandardErrors()
  findOne(@Param('id', ParseIntPipe) id: number) { return this.service.findOne(id); }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a warehouse (Admin)' })
  @ApiParam({ name: 'id', description: 'Warehouse ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' }, is_active: { type: 'boolean' } } } })
  @ApiStandardErrors()
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: any) { return this.service.update(id, dto); }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a warehouse (Admin)' })
  @ApiParam({ name: 'id', description: 'Warehouse ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number) { return this.service.remove(id); }
}
