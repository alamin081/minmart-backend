import {
  Controller,
  Get, Post, Put, Patch, Delete,
  Body, Param, Query,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery } from '@nestjs/swagger';
import { ProductDisplayService } from './product-display.service';
import {
  UpsertDisplayConfigDto,
  CreateTemplateDto,
  UpdateTemplateDto,
  CreateCustomAttributeDto,
  UpdateCustomAttributeDto,
  ReorderSectionsDto,
  AddRelatedProductDto,
} from './dto';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Product Display')
@Controller('product-display')
export class ProductDisplayController {
  constructor(private readonly displayService: ProductDisplayService) {}

  // ═══════════════════════════════════════════════════════════════
  // FIELD DEFINITIONS
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('fields')
  @ApiOperation({ summary: 'Get all field definitions (optionally filtered by product_type)' })
  @ApiQuery({ name: 'product_type', required: false, example: 'cosmetics' })
  @ApiStandardErrors()
  getFields(@Query('product_type') productType?: string) {
    return this.displayService.getFieldDefinitions(productType);
  }

  // ═══════════════════════════════════════════════════════════════
  // TEMPLATES
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('templates')
  @ApiOperation({ summary: 'List all product type templates' })
  @ApiStandardErrors()
  getTemplates() {
    return this.displayService.getTemplates();
  }

  @Post('templates')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a new product type template (Admin only)' })
  @ApiStandardErrors()
  createTemplate(@Body() dto: CreateTemplateDto) {
    return this.displayService.createTemplate(dto);
  }

  @Patch('templates/:id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a product type template (Admin only)' })
  @ApiParam({ name: 'id', description: 'Template ID', example: 1 })
  @ApiStandardErrors()
  updateTemplate(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.displayService.updateTemplate(id, dto);
  }

  @Delete('templates/:id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a product type template (Admin only, blocked if in use)' })
  @ApiParam({ name: 'id', description: 'Template ID', example: 1 })
  @ApiStandardErrors()
  deleteTemplate(@Param('id', ParseIntPipe) id: number) {
    return this.displayService.deleteTemplate(id);
  }

  // ═══════════════════════════════════════════════════════════════
  // PER-PRODUCT DISPLAY CONFIG
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('product/:productId')
  @ApiOperation({ summary: 'Get resolved display config for a product (public — used by admin editor AND storefront)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiQuery({ name: 'mode', required: false, description: 'Pass "admin" to resolve ALL field values for live preview', example: 'admin' })
  @ApiStandardErrors()
  getResolvedDisplay(
    @Param('productId', ParseIntPipe) productId: number,
    @Query('mode') mode?: string,
  ) {
    return this.displayService.resolveDisplay(productId, mode);
  }

  @Put('product/:productId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Upsert display config override for a product (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  upsertConfig(
    @Param('productId', ParseIntPipe) productId: number,
    @Body() dto: UpsertDisplayConfigDto,
  ) {
    return this.displayService.upsertDisplayConfig(productId, dto);
  }

  @Post('product/:productId/reset')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Reset display config to template defaults (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  resetConfig(@Param('productId', ParseIntPipe) productId: number) {
    return this.displayService.resetDisplayConfig(productId);
  }

  @Patch('product/:productId/sections/reorder')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Reorder layout sections via drag-drop (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  reorderSections(
    @Param('productId', ParseIntPipe) productId: number,
    @Body() dto: ReorderSectionsDto,
  ) {
    return this.displayService.reorderSections(productId, dto);
  }

  // ═══════════════════════════════════════════════════════════════
  // CUSTOM ATTRIBUTES
  // ═══════════════════════════════════════════════════════════════

  @Post('product/:productId/custom-fields')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Add a custom attribute to a product (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  addCustomField(
    @Param('productId', ParseIntPipe) productId: number,
    @Body() dto: CreateCustomAttributeDto,
  ) {
    return this.displayService.addCustomAttribute(productId, dto);
  }

  @Patch('product/:productId/custom-fields/:fieldId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a custom attribute (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiParam({ name: 'fieldId', description: 'Custom attribute ID', example: 5 })
  @ApiStandardErrors()
  updateCustomField(
    @Param('productId', ParseIntPipe) productId: number,
    @Param('fieldId', ParseIntPipe) fieldId: number,
    @Body() dto: UpdateCustomAttributeDto,
  ) {
    return this.displayService.updateCustomAttribute(productId, fieldId, dto);
  }

  @Delete('product/:productId/custom-fields/:fieldId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Remove a custom attribute (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiParam({ name: 'fieldId', description: 'Custom attribute ID', example: 5 })
  @ApiStandardErrors()
  removeCustomField(
    @Param('productId', ParseIntPipe) productId: number,
    @Param('fieldId', ParseIntPipe) fieldId: number,
  ) {
    return this.displayService.deleteCustomAttribute(productId, fieldId);
  }

  // ═══════════════════════════════════════════════════════════════
  // RELATED PRODUCTS
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('product/:productId/related')
  @ApiOperation({ summary: 'Get related products for a product' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  getRelated(@Param('productId', ParseIntPipe) productId: number) {
    return this.displayService.getRelatedProducts(productId);
  }

  @Post('product/:productId/related')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Add a related product (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  addRelated(
    @Param('productId', ParseIntPipe) productId: number,
    @Body() dto: AddRelatedProductDto,
  ) {
    return this.displayService.addRelatedProduct(productId, dto);
  }

  @Delete('product/:productId/related/:relatedId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Remove a related product (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiParam({ name: 'relatedId', description: 'Related product ID', example: 42 })
  @ApiStandardErrors()
  removeRelated(
    @Param('productId', ParseIntPipe) productId: number,
    @Param('relatedId', ParseIntPipe) relatedId: number,
  ) {
    return this.displayService.removeRelatedProduct(productId, relatedId);
  }

  // ═══════════════════════════════════════════════════════════════
  // PREVIEW
  // ═══════════════════════════════════════════════════════════════

  @Get('product/:productId/preview')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Fully-resolved render payload for live preview (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  getPreview(@Param('productId', ParseIntPipe) productId: number) {
    return this.displayService.getPreview(productId);
  }
}
