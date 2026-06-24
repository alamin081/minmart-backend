import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { CollectionsService } from './collections.service';
import { CreateCollectionDto } from './dto/create-collection.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';
import {
  AddCollectionProductsDto,
  ReorderCollectionProductsDto,
} from './dto/collection-products.dto';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('collections')
export class CollectionsController {
  constructor(private readonly service: CollectionsService) {}

  // ─── Admin CRUD ────────────────────────────────────────────────

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  create(@Body() dto: CreateCollectionDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCollectionDto,
  ) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }

  // ─── Public: Named routes (before :slug) ───────────────────────

  @Public()
  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Public()
  @Get('featured')
  findFeatured() {
    return this.service.findFeatured();
  }

  @Public()
  @Get('homepage')
  getHomepage(@Query('limit') limit?: number) {
    return this.service.getHomepageCollections(limit || 10);
  }

  @Get('admin/all')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  findAllAdmin() {
    return this.service.findAllForAdmin();
  }

  // ─── Public: Single collection ─────────────────────────────────

  @Public()
  @Get(':slug')
  findBySlug(@Param('slug') slug: string) {
    return this.service.findBySlug(slug);
  }

  // ─── Manual collection products ────────────────────────────────

  @Post(':id/products')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  addProducts(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddCollectionProductsDto,
  ) {
    return this.service.addProducts(id, dto.product_ids);
  }

  @Delete(':id/products/:productId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  removeProduct(
    @Param('id', ParseIntPipe) id: number,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.service.removeProduct(id, productId);
  }

  @Put(':id/products/order')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  reorderProducts(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReorderCollectionProductsDto,
  ) {
    return this.service.reorderProducts(id, dto.items);
  }

  // ─── Auto collection refresh ───────────────────────────────────

  @Post(':id/refresh')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  refreshCollection(@Param('id', ParseIntPipe) id: number) {
    return this.service.refreshCollection(id);
  }
}
