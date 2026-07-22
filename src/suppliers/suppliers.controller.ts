import { Controller, Get, Post, Patch, Delete, Body, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { SuppliersService } from './suppliers.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Suppliers')
@ApiBearerAuth('access-token')
@Controller('suppliers')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN, Role.MANAGER)
export class SuppliersController {
  constructor(private readonly service: SuppliersService) {}

  @Post()
  @ApiOperation({ summary: 'Create a supplier (Admin/Manager)' })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string', example: 'Rice Supplier Ltd.' }, contact_person: { type: 'string', example: 'Mr. Karim' }, phone: { type: 'string', example: '01712345678' }, email: { type: 'string', example: 'supplier@example.com' }, address: { type: 'string', example: 'Narayanganj' } }, required: ['name'] } })
  @ApiStandardErrors()
  create(@Body() dto: any) { return this.service.create(dto); }

  @Get()
  @ApiOperation({ summary: 'List all suppliers' })
  @ApiStandardErrors()
  findAll() { return this.service.findAll(); }

  @Get(':id')
  @ApiOperation({ summary: 'Get supplier by ID' })
  @ApiParam({ name: 'id', description: 'Supplier ID', example: 1 })
  @ApiStandardErrors()
  findOne(@Param('id', ParseIntPipe) id: number) { return this.service.findOne(id); }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a supplier' })
  @ApiParam({ name: 'id', description: 'Supplier ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string' }, contact_person: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, address: { type: 'string' } } } })
  @ApiStandardErrors()
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: any) { return this.service.update(id, dto); }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a supplier' })
  @ApiParam({ name: 'id', description: 'Supplier ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number) { return this.service.remove(id); }
}
