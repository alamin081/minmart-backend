import { Controller, Get, Post, Patch, Delete, Body, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { BrandsService } from './brands.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { Public } from '../common/decorators/public.decorator';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Brands')
@Controller('brands')
export class BrandsController {
  constructor(private readonly brandsService: BrandsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a brand (Admin)' })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string', example: 'ACI' }, slug: { type: 'string', example: 'aci' }, logo_url: { type: 'string', example: 'https://example.com/aci.png' }, is_active: { type: 'boolean', example: true } }, required: ['name'] } })
  @ApiStandardErrors()
  create(@Body() dto: any) {
    return this.brandsService.create(dto);
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'List all brands (public)' })
  @ApiStandardErrors()
  findAll() {
    return this.brandsService.findAll();
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Get brand by ID (public)' })
  @ApiParam({ name: 'id', description: 'Brand ID', example: 1 })
  @ApiStandardErrors()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.brandsService.findOne(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a brand (Admin)' })
  @ApiParam({ name: 'id', description: 'Brand ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string' }, slug: { type: 'string' }, logo_url: { type: 'string' }, is_active: { type: 'boolean' } } } })
  @ApiStandardErrors()
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: any) {
    return this.brandsService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a brand (Admin)' })
  @ApiParam({ name: 'id', description: 'Brand ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.brandsService.remove(id);
  }
}
