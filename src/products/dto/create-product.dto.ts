import {
  IsNotEmpty,
  IsString,
  IsNumber,
  IsOptional,
  IsBoolean,
  MaxLength,
  ValidateNested,
  IsArray,
  ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CreateVariantDto } from './create-variant.dto';

/**
 * Product Creation DTO
 *
 * Product is master information only — all pricing lives on variants.
 * Send { name, description, variants: [...] }
 * Product may have zero or more explicit variants.
 * No default/primary variant concept exists.
 */
export class CreateProductDto {
  @ApiProperty({ description: 'Product name', example: 'Miniket Rice', maxLength: 255 })
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ description: 'Product description', example: 'Premium quality Miniket rice from Bangladesh' })
  @IsOptional()
  @IsString()
  description?: string;

  // ─── Master product fields ─────────────────────────────────────

  @ApiPropertyOptional({ description: 'Category ID', example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  category_id?: number;

  @ApiPropertyOptional({ description: 'Brand ID', example: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  brand_id?: number;

  @ApiPropertyOptional({ description: 'Tax configuration ID', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  tax_id?: number;

  @ApiPropertyOptional({ description: 'Feature this product on homepage', example: false })
  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  // SEO fields
  @ApiPropertyOptional({ description: 'SEO meta title', example: 'Buy Miniket Rice Online', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  meta_title?: string;

  @ApiPropertyOptional({ description: 'SEO meta description', example: 'Best quality Miniket rice at affordable prices' })
  @IsOptional()
  @IsString()
  meta_description?: string;

  @ApiPropertyOptional({ description: 'SEO keywords (comma-separated)', example: 'rice, miniket, bangladeshi' })
  @IsOptional()
  @IsString()
  keywords?: string;

  // ─── Product Highlights ─────────────────────────────────

  @ApiPropertyOptional({ description: 'Product type/category label', example: 'Grocery', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  product_type?: string;

  @ApiPropertyOptional({ description: 'Model name', example: 'Premium Gold', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  model_name?: string;

  @ApiPropertyOptional({ description: 'Fragrance description', example: 'Natural', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fragrance?: string;

  @ApiPropertyOptional({ description: 'Item form (solid, liquid, powder, etc.)', example: 'Solid', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  item_form?: string;

  @ApiPropertyOptional({ description: 'Key features (may contain HTML/markdown)', example: 'Long grain, aromatic, pesticide-free' })
  @IsOptional()
  @IsString()
  key_features?: string;

  @ApiPropertyOptional({ description: 'Packaging type', example: 'Bag', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  packaging_type?: string;

  @ApiPropertyOptional({ description: 'Material type free text', example: 'Non-GMO', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  material_type_free?: string;

  @ApiPropertyOptional({ description: 'Ingredients list', example: '100% Miniket Rice' })
  @IsOptional()
  @IsString()
  ingredients?: string;

  @ApiPropertyOptional({ description: 'Usage instructions', example: 'Wash and cook in 1:2 ratio with water' })
  @IsOptional()
  @IsString()
  usage_instruction?: string;

  @ApiPropertyOptional({ description: 'Whether hypoallergenic', example: false })
  @IsOptional()
  @IsBoolean()
  is_hypoallergenic?: boolean;

  // ─── Specifications ─────────────────────────────────────

  @ApiPropertyOptional({ description: 'Country of origin', example: 'Bangladesh', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country_of_origin?: string;

  @ApiPropertyOptional({ description: 'Shelf life', example: '12 months', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  shelf_life?: string;

  // ─── Manufacturer ───────────────────────────────────────

  @ApiPropertyOptional({ description: 'Manufacturer name', example: 'ACI Foods Ltd.', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  manufacturer_name?: string;

  @ApiPropertyOptional({ description: 'Manufacturer address', example: 'Narayanganj, Bangladesh' })
  @IsOptional()
  @IsString()
  manufacturer_address?: string;

  // ─── Seller & Legal ─────────────────────────────────────

  @ApiPropertyOptional({ description: 'Seller name', example: 'MinMart Official', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  seller_name?: string;

  @ApiPropertyOptional({ description: 'Seller address', example: 'Dhaka, Bangladesh' })
  @IsOptional()
  @IsString()
  seller_address?: string;

  @ApiPropertyOptional({ description: 'Seller license number', example: 'BSTI-2024-12345', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  seller_license_no?: string;

  @ApiPropertyOptional({ description: 'Product disclaimer', example: 'Store in a cool, dry place' })
  @IsOptional()
  @IsString()
  disclaimer?: string;

  @ApiPropertyOptional({ description: 'Customer care contact details', example: 'Call: 09612345678' })
  @IsOptional()
  @IsString()
  customer_care_details?: string;

  // ─── Bangladesh Compliance ──────────────────────────────

  @ApiPropertyOptional({ description: 'BSTI approved', example: true })
  @IsOptional()
  @IsBoolean()
  bsti_approved?: boolean;

  @ApiPropertyOptional({ description: 'Halal certified', example: true })
  @IsOptional()
  @IsBoolean()
  halal_certified?: boolean;

  @ApiPropertyOptional({ description: 'VAT applicable', example: true })
  @IsOptional()
  @IsBoolean()
  vat_applicable?: boolean;

  @ApiPropertyOptional({ description: 'Made in Bangladesh', example: true })
  @IsOptional()
  @IsBoolean()
  made_in_bangladesh?: boolean;

  @ApiProperty({ description: 'Product variants (at least one required)', type: () => CreateVariantDto, isArray: true })
  @IsNotEmpty({ message: 'At least one variant is required.' })
  @IsArray()
  @ArrayMinSize(1, { message: 'At least one variant is required.' })
  @ValidateNested({ each: true })
  @Type(() => CreateVariantDto)
  variants: CreateVariantDto[];
}
