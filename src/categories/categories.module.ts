import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoriesService } from './categories.service';
import { CategoriesController } from './categories.controller';
import { Category } from './entities/category.entity';
import { Product } from '../products/entities/product.entity';
import { CategoryImage } from './entities/category-image.entity';
import { ImageStorageService } from '../common/services/image-storage.service';

@Module({
  imports: [TypeOrmModule.forFeature([Category, Product, CategoryImage])],
  controllers: [CategoriesController],
  providers: [CategoriesService, ImageStorageService],
})
export class CategoriesModule {}
