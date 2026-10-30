import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { Product } from './entities/product.entity';
import { ProductVariant } from './entities/product-variant.entity';
import { ProductAttribute } from './entities/product-attribute.entity';
import { ProductAttributeValue } from './entities/product-attribute-value.entity';
import { ProductVariantAttributeValue } from './entities/product-variant-attribute-value.entity';
import { ProductTag } from './entities/product-tag.entity';
import { RichTextSubscriber } from '../common/security/rich-text.subscriber';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      ProductVariant,
      ProductAttribute,
      ProductAttributeValue,
      ProductVariantAttributeValue,
      ProductTag,
    ]),
  ],
  controllers: [ProductsController],
  // B7b-1: sanitizes product / custom-attribute / layout rich text on every ORM write.
  providers: [ProductsService, RichTextSubscriber],
  exports: [ProductsService],
})
export class ProductsModule {}
