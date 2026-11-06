import {
  Controller, Post, Get, Patch, Param, Delete, Res,
  ParseIntPipe, UseInterceptors, UploadedFile, NotFoundException, UseGuards,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { ProductImagesService } from './product-images.service';
import { StorageService } from '../storage/storage.service';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';
import { Throttle } from '@nestjs/throttler';

@Throttle({ default: { limit: 500, ttl: 60000 } })
@ApiTags('Product Images')
@Controller('product-images')
export class ProductImagesController {
  constructor(
    private readonly service: ProductImagesService,
    private readonly storageService: StorageService,
  ) {}

  // 1️⃣ Serve raw image binary by image ID (PUBLIC — no auth for <img src>)
  // ⚠️ MUST be before :productId to avoid NestJS matching "file" as productId
  @Public()
  @Get('file/:id')
  @ApiOperation({ summary: 'Serve raw product image binary (public)' })
  @ApiParam({ name: 'id', description: 'Image ID', example: 1 })
  async serveImage(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const image = await this.service.findOne(id);
    if (!image) throw new NotFoundException('Image not found');

    // If we have a MediaAsset reference, use StorageService to get a
    // serving URL (pre-signed for S3, internal route for DATABASE)
    if (image.media_asset_id) {
      const url = await this.storageService.getServingUrl(image.media_asset_id);
      res.redirect(url);
      return;
    }

    // Legacy fallback: redirect to stored image_url
    if (image.image_url) {
      res.redirect(image.image_url);
    } else {
      throw new NotFoundException('No image data available');
    }
  }

  // 2️⃣ Upload product image (multipart/form-data)
  // T0 S1: catalog media is staff-only — same roles as the ProductsController writes.
  // RolesGuard runs before the interceptor, so a customer's upload is never read.
  @Post(':productId')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @UseInterceptors(FileInterceptor('file'))
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Upload a product image (Admin/Manager)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @ApiStandardErrors()
  uploadImage(
    @Param('productId', ParseIntPipe) productId: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.uploadImage(productId, file);
  }

  // 3️⃣ Get all images of a product (metadata only, no binary)
  @Get(':productId')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get all images for a product (metadata only)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  findByProduct(@Param('productId', ParseIntPipe) productId: number) {
    return this.service.findByProduct(productId);
  }

  // 4️⃣ Set image as primary (sort_order = 0)
  @Patch(':id/primary')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Set an image as primary for its product (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Image ID', example: 1 })
  @ApiStandardErrors()
  setPrimary(@Param('id', ParseIntPipe) id: number) {
    return this.service.setPrimary(id);
  }

  // 5️⃣ Delete product image
  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a product image (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Image ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}
