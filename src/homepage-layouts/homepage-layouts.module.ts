import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HomepageLayoutsController } from './homepage-layouts.controller';
import { HomepageLayoutsService } from './homepage-layouts.service';
import { HomepageLayoutConfig } from './entities/homepage-layout-config.entity';
import { PromoBanner } from '../promo-banners/entities/promo-banner.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([HomepageLayoutConfig, PromoBanner]),
  ],
  controllers: [HomepageLayoutsController],
  providers: [HomepageLayoutsService],
  exports: [HomepageLayoutsService],
})
export class HomepageLayoutsModule {}
