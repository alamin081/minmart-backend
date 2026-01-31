import {
  Controller,
  Post,
  Get,
  Param,
  Delete,
  ParseIntPipe,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProductImagesService } from './product-images.service';

@Controller('product-images')
export class ProductImagesController {
  constructor(private readonly service: ProductImagesService) {}

  // 1️⃣ Upload product image (Industry standard)
  @Post(':productId')
  @UseInterceptors(FileInterceptor('file'))
  uploadImage(
    @Param('productId', ParseIntPipe) productId: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.uploadImage(productId, file);
  }

  // 2️⃣ Get all images of a product
  @Get(':productId')
  findByProduct(@Param('productId', ParseIntPipe) productId: number) {
    return this.service.findByProduct(productId);
  }

  // 3️⃣ Delete product image
  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}
