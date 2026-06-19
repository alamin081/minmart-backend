import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Patch,
  Delete,
  Query,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { CategoriesService } from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CategoryProductsQueryDto } from './dto/category-products-query.dto';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('categories')
export class CategoriesController {
  constructor(private readonly service: CategoriesService) {}

  // ─── Admin CRUD ────────────────────────────────────────────

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  create(@Body() dto: CreateCategoryDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }

  // ─── Public: List & Tree ───────────────────────────────────
  // NOTE: Named routes (tree, featured, level, menu, slug) MUST be
  // registered BEFORE the :id param route to avoid NestJS matching
  // "featured" as an ID.

  @Public()
  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Public()
  @Get('tree')
  getTree(@Query('includeProductCount') includeProductCount?: string) {
    // Query params come as strings; treat 'true' / '1' as truthy
    const withCount = includeProductCount === 'true' || includeProductCount === '1';
    return this.service.getTree(withCount);
  }

  @Public()
  @Get('featured')
  getFeatured() {
    return this.service.getFeatured();
  }

  @Public()
  @Get('homepage')
  getHomepage() {
    return this.service.getHomepageCategories();
  }

  @Public()
  @Get('menu')
  getMenu() {
    return this.service.getMenuCategories();
  }

  @Public()
  @Get('level/:level')
  getByLevel(@Param('level', ParseIntPipe) level: number) {
    return this.service.getByLevel(level);
  }

  @Public()
  @Get('slug/:slug')
  findBySlug(@Param('slug') slug: string) {
    return this.service.findBySlug(slug);
  }

  // ─── Public: Parameterized routes ──────────────────────────
  // These use :id or :idOrSlug and must come AFTER all named routes.

  // Breadcrumbs — supports numeric ID
  @Public()
  @Get(':id/breadcrumbs')
  getBreadcrumbs(@Param('id', ParseIntPipe) id: number) {
    return this.service.getBreadcrumbs(id);
  }

  // Existing: products by category ID (backward compatible)
  @Public()
  @Get(':id/products')
  getProductsByCategory(
    @Param('id', ParseIntPipe) categoryId: number,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
    @Query('search') search?: string,
  ) {
    return this.service.getProductsByCategory(categoryId, { page, limit, search });
  }

  // NEW: Category page bootstrap — single call for everything the frontend needs
  @Public()
  @Get(':idOrSlug/page-data')
  getCategoryPageData(@Param('idOrSlug') idOrSlug: string) {
    return this.service.getCategoryPageData(idOrSlug);
  }

  // NEW: Descendant products via materialized path (slug or ID)
  @Public()
  @Get(':idOrSlug/all-products')
  getDescendantProducts(
    @Param('idOrSlug') idOrSlug: string,
    @Query() query: CategoryProductsQueryDto,
  ) {
    return this.service.getProductsByIdOrSlug(idOrSlug, query);
  }

  // ─── Public: Single category (must be LAST — :id is a catch-all) ──

  @Public()
  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOneWithProducts(id);
  }
}
