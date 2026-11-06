import {
  Controller, Get, Post, Put, Body, Patch, Param,
  Delete, Query, ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CreateVariantDto } from './dto/create-variant.dto';
import { UpdateVariantDto } from './dto/update-variant.dto';
import { ProductFilterDto } from './dto/product-filter.dto';
import { AddTagsDto } from './dto/add-tags.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';

@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  // ─── Product CRUD ──────────────────────────────────────────────

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a new product with variants (Admin/Manager)' })
  @ApiStandardErrors()
  create(@Body() dto: CreateProductDto) {
    return this.productsService.create(dto);
  }

  @Public()
  @Get()
  @ApiOperation({
    summary: 'List products with filtering, sorting, and pagination',
    description: 'status and include_deleted are honoured only for staff (a valid staff access token); other callers always get ACTIVE, not-deleted products. cost_price is returned to staff only.',
  })
  @ApiStandardErrors()
  findAll(@Query() filters: ProductFilterDto, @CurrentUser() viewer?: JwtPayload) {
    return this.productsService.findAll(filters, viewer);
  }

  // ─── Named routes (MUST be before :id) ─────────────────────────

  @Get('trash')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER, Role.SUPER_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List soft-deleted products (Trash view — Admin/Manager)' })
  @ApiStandardErrors()
  findTrashed(@Query() filters: ProductFilterDto, @CurrentUser() viewer: JwtPayload) {
    return this.productsService.findAll({ ...filters, include_deleted: true }, viewer);
  }

  @Public()
  @Get('tags')
  @ApiOperation({ summary: 'Get all unique product tags' })
  @ApiStandardErrors()
  getAllTags() {
    return this.productsService.getAllUniqueTags();
  }

  @Post('attributes')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a product attribute (Admin/Manager)' })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string', example: 'Color' }, display_name: { type: 'string', example: 'Product Color' } }, required: ['name'] } })
  @ApiStandardErrors()
  createAttribute(@Body() body: { name: string; display_name?: string }) {
    return this.productsService.createAttribute(body.name, body.display_name);
  }

  @Public()
  @Get('attributes/all')
  @ApiOperation({ summary: 'Get all product attributes with values' })
  @ApiStandardErrors()
  getAllAttributes() {
    return this.productsService.findAllAttributes();
  }

  @Post('attributes/:id/values')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Add a value to a product attribute (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Attribute ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { value: { type: 'string', example: 'Red' } }, required: ['value'] } })
  @ApiStandardErrors()
  createAttributeValue(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { value: string },
  ) {
    return this.productsService.createAttributeValue(id, body.value);
  }

  // ─── Parameterized routes (:id) ────────────────────────────────

  @Public()
  @Get(':id')
  @ApiOperation({
    summary: 'Get product by ID with variants and details',
    description: 'Non-staff callers get 404 for a product that is not ACTIVE. cost_price is returned to staff only.',
  })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() viewer?: JwtPayload) {
    return this.productsService.findOneForViewer(id, viewer);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a product (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Soft-delete a product (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
  ) {
    return this.productsService.remove(id, userId);
  }

  @Patch(':id/restore')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Restore a soft-deleted product (Admin)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  restore(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.restore(id);
  }

  // ─── Tag Endpoints ─────────────────────────────────────────────

  @Public()
  @Get(':id/tags')
  @ApiOperation({ summary: 'Get tags for a product' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  getProductTags(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.getProductTags(id);
  }

  @Post(':id/tags')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Add tags to a product (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  addTags(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddTagsDto,
  ) {
    return this.productsService.addTags(id, dto.tags);
  }

  @Put(':id/tags')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Replace all tags on a product (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  replaceTags(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddTagsDto,
  ) {
    return this.productsService.replaceTags(id, dto.tags);
  }

  @Delete(':id/tags/:tag')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Remove a single tag from a product (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiParam({ name: 'tag', description: 'Tag value to remove', example: 'organic' })
  @ApiStandardErrors()
  removeTag(
    @Param('id', ParseIntPipe) id: number,
    @Param('tag') tag: string,
  ) {
    return this.productsService.removeTag(id, tag);
  }

  // ─── Variant CRUD ──────────────────────────────────────────────

  @Public()
  @Get(':id/variants')
  @ApiOperation({ summary: 'Get all variants for a product' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  getVariants(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.findVariantsByProduct(id);
  }

  @Post(':id/variants')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Add a variant to a product (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  addVariant(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateVariantDto,
  ) {
    return this.productsService.addVariant(id, dto);
  }

  @Patch(':id/variants/:variantId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a product variant (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiParam({ name: 'variantId', description: 'Variant ID', example: 5 })
  @ApiStandardErrors()
  updateVariant(
    @Param('id', ParseIntPipe) id: number,
    @Param('variantId', ParseIntPipe) variantId: number,
    @Body() dto: UpdateVariantDto,
  ) {
    return this.productsService.updateVariant(id, variantId, dto);
  }

  @Delete(':id/variants/:variantId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a product variant (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Product ID', example: 1 })
  @ApiParam({ name: 'variantId', description: 'Variant ID', example: 5 })
  @ApiStandardErrors()
  removeVariant(
    @Param('id', ParseIntPipe) id: number,
    @Param('variantId', ParseIntPipe) variantId: number,
  ) {
    return this.productsService.removeVariant(id, variantId);
  }
}
