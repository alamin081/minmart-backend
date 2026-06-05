import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CreateVariantDto } from './dto/create-variant.dto';
import { UpdateVariantDto } from './dto/update-variant.dto';
import { ProductFilterDto } from './dto/product-filter.dto';
import { AddTagsDto } from './dto/add-tags.dto';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  // ─── Product CRUD ──────────────────────────────────────────────

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  create(@Body() dto: CreateProductDto) {
    return this.productsService.create(dto);
  }

  @Public()
  @Get()
  findAll(@Query() filters: ProductFilterDto) {
    return this.productsService.findAll(filters);
  }

  // ─── Named routes (MUST be before :id) ─────────────────────────

  @Public()
  @Get('tags')
  getAllTags() {
    return this.productsService.getAllUniqueTags();
  }

  @Post('attributes')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  createAttribute(@Body() body: { name: string; display_name?: string }) {
    return this.productsService.createAttribute(body.name, body.display_name);
  }

  @Public()
  @Get('attributes/all')
  getAllAttributes() {
    return this.productsService.findAllAttributes();
  }

  @Post('attributes/:id/values')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  createAttributeValue(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { value: string },
  ) {
    return this.productsService.createAttributeValue(id, body.value);
  }

  // ─── Parameterized routes (:id) ────────────────────────────────

  @Public()
  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.findOne(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.remove(id);
  }

  @Patch(':id/restore')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  restore(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.restore(id);
  }

  // ─── Tag Endpoints ─────────────────────────────────────────────

  @Public()
  @Get(':id/tags')
  getProductTags(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.getProductTags(id);
  }

  @Post(':id/tags')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  addTags(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddTagsDto,
  ) {
    return this.productsService.addTags(id, dto.tags);
  }

  @Put(':id/tags')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  replaceTags(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddTagsDto,
  ) {
    return this.productsService.replaceTags(id, dto.tags);
  }

  @Delete(':id/tags/:tag')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  removeTag(
    @Param('id', ParseIntPipe) id: number,
    @Param('tag') tag: string,
  ) {
    return this.productsService.removeTag(id, tag);
  }

  // ─── Variant CRUD ──────────────────────────────────────────────

  @Public()
  @Get(':id/variants')
  getVariants(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.findVariantsByProduct(id);
  }

  @Post(':id/variants')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  addVariant(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateVariantDto,
  ) {
    return this.productsService.addVariant(id, dto);
  }

  @Patch(':id/variants/:variantId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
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
  removeVariant(
    @Param('id', ParseIntPipe) id: number,
    @Param('variantId', ParseIntPipe) variantId: number,
  ) {
    return this.productsService.removeVariant(id, variantId);
  }
}

