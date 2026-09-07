import {
  Controller, Get, Post, Put, Patch, Delete, Body, Param,
  Query, ParseIntPipe, UseGuards, UseInterceptors,
  UploadedFile, Res, NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { CollectionsService } from './collections.service';
import { StorageService } from '../storage/storage.service';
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
import { ApiStandardErrors } from '../common/swagger';
import { Throttle } from '@nestjs/throttler';

@Throttle({ default: { limit: 500, ttl: 60000 } })
@ApiTags('Collections')
@Controller('collections')
export class CollectionsController {
  constructor(
    private readonly service: CollectionsService,
    private readonly storageService: StorageService,
  ) {}

  // ─── Admin CRUD ────────────────────────────────────────────────

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a product collection (Admin/Manager)' })
  @ApiStandardErrors()
  create(@Body() dto: CreateCollectionDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a collection (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiStandardErrors()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCollectionDto,
  ) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a collection (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }

  // ─── Public: Named routes (before :slug) ───────────────────────

  @Public()
  @Get()
  @ApiOperation({ summary: 'List all active collections (public)' })
  @ApiStandardErrors()
  findAll() {
    return this.service.findAll();
  }

  @Public()
  @Get('featured')
  @ApiOperation({ summary: 'Get featured collections (public)' })
  @ApiStandardErrors()
  findFeatured() {
    return this.service.findFeatured();
  }

  @Public()
  @Get('homepage')
  @ApiOperation({ summary: 'Get homepage collections (public)' })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiStandardErrors()
  getHomepage(@Query('limit') limit?: number) {
    return this.service.getHomepageCollections(limit || 10);
  }

  @Get('admin/all')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List all collections including inactive (Admin)' })
  @ApiStandardErrors()
  findAllAdmin() {
    return this.service.findAllForAdmin();
  }

  // ─── Public: Single collection ─────────────────────────────────

  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Get collection by slug with products (public)' })
  @ApiParam({ name: 'slug', description: 'Collection slug', example: 'summer-essentials' })
  @ApiStandardErrors()
  findBySlug(@Param('slug') slug: string) {
    return this.service.findBySlug(slug);
  }

  // ─── Manual collection products ────────────────────────────────

  @Post(':id/products')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Add products to a manual collection (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiStandardErrors()
  addProducts(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddCollectionProductsDto,
  ) {
    return this.service.addProducts(id, dto.product_ids);
  }

  @Delete(':id/products/:productId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Remove a product from a collection (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 5 })
  @ApiStandardErrors()
  removeProduct(
    @Param('id', ParseIntPipe) id: number,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.service.removeProduct(id, productId);
  }

  @Put(':id/products/order')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Reorder products in a collection (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiStandardErrors()
  reorderProducts(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReorderCollectionProductsDto,
  ) {
    return this.service.reorderProducts(id, dto.items);
  }

  // ─── Image Upload & Serving ────────────────────────────────────

  @Public()
  @Get(':id/image/raw')
  @ApiOperation({ summary: 'Serve raw collection image binary (public)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  async serveRawImage(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const collection = await this.service.getRawImage(id);

    // Use pre-signed URL for S3 images via StorageService
    if (collection.media_asset_id) {
      const url = await this.storageService.getServingUrl(collection.media_asset_id);
      res.redirect(url);
      return;
    }

    // Legacy fallback
    if (collection.image_url) {
      res.redirect(collection.image_url);
    } else {
      throw new NotFoundException('No image data available for this collection');
    }
  }

  @Post(':id/image')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @UseInterceptors(FileInterceptor('image'))
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Upload collection image (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { image: { type: 'string', format: 'binary' } }, required: ['image'] } })
  @ApiStandardErrors()
  uploadImage(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.uploadImage(id, file);
  }

  @Delete(':id/image')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Remove collection image (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiStandardErrors()
  removeImage(@Param('id', ParseIntPipe) id: number) {
    return this.service.removeImage(id);
  }

  // ─── Auto collection refresh ───────────────────────────────────

  @Post(':id/refresh')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Refresh auto-collection products (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Collection ID', example: 1 })
  @ApiStandardErrors()
  refreshCollection(@Param('id', ParseIntPipe) id: number) {
    return this.service.refreshCollection(id);
  }
}
