import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PromoBannersController } from './promo-banners.controller';
import { PromoBannersService } from './promo-banners.service';
import { PromoBanner } from './entities/promo-banner.entity';
import { Collection } from '../collections/entities/collection.entity';
import { Category } from '../categories/entities/category.entity';
import { Product } from '../products/entities/product.entity';
import { ImageStorageService } from '../common/services/image-storage.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([PromoBanner, Collection, Category, Product]),
  ],
  controllers: [PromoBannersController],
  providers: [PromoBannersService, ImageStorageService],
  exports: [PromoBannersService],
})
export class PromoBannersModule {}
