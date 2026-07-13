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
  UseInterceptors,
  UploadedFile,
  Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { CategoriesService } from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CategoryProductsQueryDto } from './dto/category-products-query.dto';
import { UploadCategoryImageDto } from './dto/upload-category-image.dto';
import { Public } from '../common/decorators/public.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permission } from '../common/enums/permission.enum';

@Controller('categories')
export class CategoriesController {
  constructor(private readonly service: CategoriesService) {}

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
  async create(@Body() dto: CreateCategoryDto) {
    const created = await this.service.create(dto);
    return this.transformCategoryResponse(created);
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_UPDATE)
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
  async remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }

  @Patch(':id/restore')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_UPDATE)
  async restore(@Param('id', ParseIntPipe) id: number) {
    const restored = await this.service.restore(id);
    return this.transformCategoryResponse(restored);
  }

  // ─── Image Upload & Fetching ──────────────────────────────

  @Post(':id/images')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.CATEGORIES_UPDATE)
  @UseInterceptors(FileInterceptor('file'))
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
  async deleteImage(
    @Param('id', ParseIntPipe) id: number,
    @Param('imageType') imageType: string,
  ) {
    await this.service.deleteCategoryImage(id, imageType);
    return { success: true };
  }

  @Public()
  @Get(':id/images/:imageId/raw')
  async serveRawImage(
    @Param('id', ParseIntPipe) categoryId: number,
    @Param('imageId', ParseIntPipe) imageId: number,
    @Res() res: Response,
  ) {
    const image = await this.service.getRawImage(categoryId, imageId);
    res.setHeader('Content-Type', image.mimeType);
    res.setHeader('Content-Length', image.fileSize);
    res.send(image.imageData);
  }

  // ─── Public: List & Tree ───────────────────────────────────

  @Public()
  @Get()
  async findAll() {
    const list = await this.service.findAll();
    return list.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('tree')
  async getTree(@Query('includeProductCount') includeProductCount?: string) {
    const withCount = includeProductCount === 'true' || includeProductCount === '1';
    const tree = await this.service.getTree(withCount);
    return this.transformCategoryTree(tree);
  }

  @Public()
  @Get('featured')
  async getFeatured() {
    const featured = await this.service.getFeatured();
    return featured.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('homepage')
  async getHomepage() {
    const list = await this.service.getHomepageCategories();
    return list.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('menu')
  async getMenu() {
    const menu = await this.service.getMenuCategories();
    return this.transformCategoryTree(menu);
  }

  @Public()
  @Get('level/:level')
  async getByLevel(@Param('level', ParseIntPipe) level: number) {
    const list = await this.service.getByLevel(level);
    return list.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get('slug/:slug')
  async findBySlug(@Param('slug') slug: string) {
    const category = await this.service.findBySlug(slug);
    return this.transformCategoryResponse(category);
  }

  // ─── Public: Parameterized routes ──────────────────────────

  @Public()
  @Get(':id/breadcrumbs')
  async getBreadcrumbs(@Param('id', ParseIntPipe) id: number) {
    const chain = await this.service.getBreadcrumbs(id);
    return chain.map((c) => this.transformCategoryResponse(c));
  }

  @Public()
  @Get(':id/products')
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
  async getDescendantProducts(
    @Param('idOrSlug') idOrSlug: string,
    @Query() query: CategoryProductsQueryDto,
  ) {
    return this.service.getProductsByIdOrSlug(idOrSlug, query);
  }

  // ─── Public: Single category (must be LAST) ────────────────

  @Public()
  @Get(':id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    const category = await this.service.findOneWithProducts(id);
    return this.transformCategoryResponse(category);
  }
}
