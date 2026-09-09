import {
  Controller, Get, Post, Body, Param, Patch, Delete,
  Query, ParseIntPipe, UseGuards, UseInterceptors,
  UploadedFile, Res, NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { CategoriesService } from './categories.service';
import { StorageService } from '../storage/storage.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CategoryProductsQueryDto } from './dto/category-products-query.dto';
import { UploadCategoryImageDto } from './dto/upload-category-image.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permission } from '../common/enums/permission.enum';
import { ApiStandardErrors } from '../common/swagger';
import { Throttle } from '@nestjs/throttler';

@Throttle({ default: { limit: 500, ttl: 60000 } })
@ApiTags('Categories')
@Controller('categories')
export class CategoriesController {
  constructor(
    private readonly service: CategoriesService,
    private readonly storageService: StorageService,
  ) {}

  // ─── Response Transformation Helpers ──────────────────────────

  private transformCategoryResponse(category: any): any {
    if (!category) return category;

    // If it's a raw TypeORM entity or has relation, map it safely
    const resolvedImages: Record<string, string> = {};
    const imagesList = category.images || [];
    
    let image_url = null;
    let banner_image = null;

    for (const img of imagesList) {
      const resolvedUrl = img.imageUrl || `/api/v1/categories/${category.id}/images/${img.id}/raw`;
      resolvedImages[img.imageType] = resolvedUrl;

      if (img.imageType === 'thumbnail') {
        image_url = resolvedUrl;
      } else if (img.imageType === 'cover_banner') {
        banner_image = resolvedUrl;
      }
    }

    const { images, ...rest } = category;
    return {
      ...rest,
      image_url,
      banner_image,
      images: imagesList.map((img: any) => ({
        id: img.id,
        imageType: img.imageType,
        imageUrl: img.imageUrl || `/api/v1/categories/${category.id}/images/${img.id}/raw`,
        mimeType: img.mimeType,
        fileSize: img.fileSize,
        sortOrder: img.sortOrder,
        createdAt: img.createdAt,
      })),
    };
  }

  private transformCategoryTree(nodes: any[]): any[] {
    if (!nodes) return [];
    return nodes.map((node) => {
      const transformed = this.transformCategoryResponse(node);
      if (node.children && node.children.length > 0) {
        transformed.children = this.transformCategoryTree(node.children);
      } else {
        transformed.children = [];
      }
      return transformed;
    });
  }

  // ─── Admin CRUD ────────────────────────────────────────────

  @Post()
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_CREATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a new category (requires CATEGORIES_CREATE)' })
  @ApiStandardErrors()
  async create(@Body() dto: CreateCategoryDto) {
    const created = await this.service.create(dto);
    return this.transformCategoryResponse(created);
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a category (requires CATEGORIES_UPDATE)' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 1 })
  @ApiStandardErrors()
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCategoryDto,
  ) {
    const updated = await this.service.update(id, dto);
    return this.transformCategoryResponse(updated);
  }

  @Delete(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_DELETE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Soft-delete a category (requires CATEGORIES_DELETE)' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 1 })
  @ApiStandardErrors()
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
  ) {
    return this.service.remove(id, userId);
  }

  @Patch(':id/restore')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Restore a soft-deleted category' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 1 })
  @ApiStandardErrors()
  async restore(@Param('id', ParseIntPipe) id: number) {
    const restored = await this.service.restore(id);
    return this.transformCategoryResponse(restored);
  }

  // ─── Image Upload & Fetching ──────────────────────────────

  @Post(':id/images')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_UPDATE)
  @UseInterceptors(FileInterceptor('file'))
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Upload a category image' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 1 })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, imageType: { type: 'string', enum: ['icon', 'thumbnail', 'cover_banner', 'mobile_banner'] } }, required: ['file', 'imageType'] } })
  @ApiStandardErrors()
  async uploadImage(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UploadCategoryImageDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    const saved = await this.service.uploadCategoryImage(id, dto.imageType, file);
    return this.transformCategoryResponse(saved);
  }

  @Delete(':id/images/:imageType')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a category image by type' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 1 })
  @ApiParam({ name: 'imageType', description: 'Image type to delete', example: 'thumbnail' })
  @ApiStandardErrors()
  async deleteImage(
    @Param('id', ParseIntPipe) id: number,
    @Param('imageType') imageType: string,
  ) {
    await this.service.deleteCategoryImage(id, imageType);
    return { success: true };
  }

  @Public()
  @Get(':id/images/:imageId/raw')
  @ApiOperation({ summary: 'Serve raw category image binary' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 1 })
  @ApiParam({ name: 'imageId', description: 'Image record ID', example: 10 })
  async serveRawImage(
    @Param('id', ParseIntPipe) categoryId: number,
    @Param('imageId', ParseIntPipe) imageId: number,
    @Res() res: Response,
  ) {
    const image = await this.service.getRawImage(categoryId, imageId);

    // Use pre-signed URL for S3 images
    if (image.mediaAssetId) {
      const url = await this.storageService.getServingUrl(image.mediaAssetId);
      res.redirect(url);
      return;
    }

    // Legacy fallback
    if (image.imageUrl) {
      res.redirect(image.imageUrl);
    } else {
      throw new NotFoundException('No image data available');
    }
  }

  // ─── Public: List & Tree ───────────────────────────────────

  @Public()
  @Get()
  @ApiOperation({ summary: 'List all categories (flat list)' })
  @ApiStandardErrors()
  async findAll() {
    const list = await this.service.findAll();
    return list.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('tree')
  @ApiOperation({ summary: 'Get full category tree with nested children' })
  @ApiQuery({ name: 'includeProductCount', required: false, description: 'Include product counts', example: 'true' })
  @ApiStandardErrors()
  async getTree(@Query('includeProductCount') includeProductCount?: string) {
    const withCount = includeProductCount === 'true' || includeProductCount === '1';
    const tree = await this.service.getTree(withCount);
    return this.transformCategoryTree(tree);
  }

  @Public()
  @Get('featured')
  @ApiOperation({ summary: 'Get featured categories' })
  @ApiStandardErrors()
  async getFeatured() {
    const featured = await this.service.getFeatured();
    return featured.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('homepage')
  @ApiOperation({ summary: 'Get homepage categories' })
  @ApiStandardErrors()
  async getHomepage() {
    const list = await this.service.getHomepageCategories();
    return list.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('menu')
  @ApiOperation({ summary: 'Get menu categories as tree' })
  @ApiStandardErrors()
  async getMenu() {
    const menu = await this.service.getMenuCategories();
    return this.transformCategoryTree(menu);
  }

  @Public()
  @Get('level/:level')
  @ApiOperation({ summary: 'Get categories by depth level' })
  @ApiParam({ name: 'level', description: 'Depth level (0 = root)', example: 0 })
  @ApiStandardErrors()
  async getByLevel(@Param('level', ParseIntPipe) level: number) {
    const list = await this.service.getByLevel(level);
    return list.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('slug/:slug')
  @ApiOperation({ summary: 'Find a category by slug' })
  @ApiParam({ name: 'slug', description: 'Category slug', example: 'rice-grains' })
  @ApiStandardErrors()
  async findBySlug(@Param('slug') slug: string) {
    const category = await this.service.findBySlug(slug);
    return this.transformCategoryResponse(category);
  }

  // ─── Public: Parameterized routes ──────────────────────────

  @Public()
  @Get(':id/breadcrumbs')
  @ApiOperation({ summary: 'Get breadcrumb chain for a category' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 5 })
  @ApiStandardErrors()
  async getBreadcrumbs(@Param('id', ParseIntPipe) id: number) {
    const chain = await this.service.getBreadcrumbs(id);
    return chain.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get(':id/products')
  @ApiOperation({ summary: 'Get products in a category (paginated)' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 5 })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiQuery({ name: 'search', required: false })
  @ApiStandardErrors()
  async getProductsByCategory(
    @Param('id', ParseIntPipe) categoryId: number,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
    @Query('search') search?: string,
  ) {
    return this.service.getProductsByCategory(categoryId, { page, limit, search });
  }

  @Public()
  @Get(':idOrSlug/page-data')
  @ApiOperation({ summary: 'Get complete category page data (category + breadcrumbs + subcategories + products)' })
  @ApiParam({ name: 'idOrSlug', description: 'Category ID or slug', example: 'rice-grains' })
  @ApiStandardErrors()
  async getCategoryPageData(@Param('idOrSlug') idOrSlug: string) {
    const data = await this.service.getCategoryPageData(idOrSlug);
    return {
      category: this.transformCategoryResponse(data.category),
      breadcrumb: (data.breadcrumb || []).map((c) => this.transformCategoryResponse(c)),
      subcategoryTree: this.transformCategoryTree(data.subcategoryTree),
      products: data.products,
    };
  }

  @Public()
  @Get(':idOrSlug/all-products')
  @ApiOperation({ summary: 'Get all products from category and its descendants' })
  @ApiParam({ name: 'idOrSlug', description: 'Category ID or slug', example: 'rice-grains' })
  @ApiStandardErrors()
  async getDescendantProducts(
    @Param('idOrSlug') idOrSlug: string,
    @Query() query: CategoryProductsQueryDto,
  ) {
    return this.service.getProductsByIdOrSlug(idOrSlug, query);
  }

  // ─── Public: Single category (must be LAST) ────────────────

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get category by ID with products' })
  @ApiParam({ name: 'id', description: 'Category ID', example: 1 })
  @ApiStandardErrors()
  async findOne(@Param('id', ParseIntPipe) id: number) {
    const category = await this.service.findOneWithProducts(id);
    return this.transformCategoryResponse(category);
  }
}
