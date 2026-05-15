import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Delete,
  Res,
  ParseIntPipe,
  UseInterceptors,
  UploadedFile,
  NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ProductImagesService } from './product-images.service';
import { Public } from '../common/decorators/public.decorator';

@Controller('product-images')
export class ProductImagesController {
  constructor(private readonly service: ProductImagesService) {}

  // 1️⃣ Serve raw image binary by image ID (PUBLIC — no auth for <img src>)
  // ⚠️ MUST be before :productId to avoid NestJS matching "file" as productId
  @Public()
  @Get('file/:id')
  async serveImage(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const image = await this.service.findOne(id);
    if (!image) throw new NotFoundException('Image not found');

    if (image.image_data) {
      res.set({
        'Content-Type': image.mime_type || 'image/jpeg',
        'Content-Length': image.image_data.length.toString(),
        'Cache-Control': 'public, max-age=86400',
      });
      res.send(image.image_data);
    } else if (image.image_url) {
      res.redirect(image.image_url);
    } else {
      throw new NotFoundException('No image data available');
    }
  }

  // 2️⃣ Upload product image (multipart/form-data)
  @Post(':productId')
  @UseInterceptors(FileInterceptor('file'))
  uploadImage(
    @Param('productId', ParseIntPipe) productId: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.uploadImage(productId, file);
  }

  // 3️⃣ Get all images of a product (metadata only, no binary)
  @Get(':productId')
  findByProduct(@Param('productId', ParseIntPipe) productId: number) {
    return this.service.findByProduct(productId);
  }

  // 4️⃣ Set image as primary (sort_order = 0)
  @Patch(':id/primary')
  setPrimary(@Param('id', ParseIntPipe) id: number) {
    return this.service.setPrimary(id);
  }

  // 5️⃣ Delete product image
  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}
