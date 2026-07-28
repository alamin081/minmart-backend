import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductDisplayController } from './product-display.controller';
import { ProductDisplayService } from './product-display.service';
import { ProductDisplaySeederService } from './product-display.seeder.service';

// New entities
import { FieldDefinition } from './entities/field-definition.entity';
import { ProductTypeTemplate } from './entities/product-type-template.entity';
import { ProductDisplayConfig } from './entities/product-display-config.entity';
import { ProductCustomAttribute } from './entities/product-custom-attribute.entity';
import { ProductRelatedProduct } from './entities/product-related-product.entity';

// Existing entity — read-only access for display resolution
import { Product } from '../products/entities/product.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      // New display entities
      FieldDefinition,
      ProductTypeTemplate,
      ProductDisplayConfig,
      ProductCustomAttribute,
      ProductRelatedProduct,
      // Existing entity (read-only — for resolveDisplay query)
      Product,
    ]),
  ],
  controllers: [ProductDisplayController],
  providers: [ProductDisplayService, ProductDisplaySeederService],
  exports: [ProductDisplayService],
})
export class ProductDisplayModule {}
