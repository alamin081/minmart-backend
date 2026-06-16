import {
  IsNotEmpty,
  IsString,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsEnum,
  MaxLength,
  Min,
  ValidateNested,
  IsArray,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreateVariantDto } from './create-variant.dto';
import { UnitType } from '../../common/enums/unit-type.enum';

/**
 * Product Creation DTO
 *
 * MODE 1 — Simple product (backward compatible):
 *   Send { name, price, sku, quantity, unit, ... } without `variants[]`
 *   → System auto-creates a default variant from these fields
 *   → These fields are NOT stored on the product — they become the variant
 *
 * MODE 2 — Multi-variant product:
 *   Send { name, description, variants: [...] }
 *   → Product is a master container, all pricing at variant level
 *   → product.defaultVariant is set to the first (or marked default) variant
 */
export class CreateProductDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  // ─── Variant Shorthand Fields (for simple product creation) ─────
  // These are used ONLY when `variants[]` is not provided.
  // They create a single default variant — NOT stored on the product table.

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount_price?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  sku?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  weight?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cost_price?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001, { message: 'Quantity must be greater than 0' })
  quantity?: number;

  @IsOptional()
  @IsEnum(UnitType, { message: 'Invalid unit type' })
  unit?: UnitType;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  compare_at_price?: number;

  // ─── Master product fields ─────────────────────────────────────

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  category_id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  brand_id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  tax_id?: number;

  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  // SEO fields
  @IsOptional()
  @IsString()
  @MaxLength(255)
  meta_title?: string;

  @IsOptional()
  @IsString()
  meta_description?: string;

  @IsOptional()
  @IsString()
  keywords?: string;

  // ─── Product Highlights ─────────────────────────────────

  @IsOptional()
  @IsString()
  @MaxLength(255)
  product_type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  model_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  fragrance?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  item_form?: string;

  @IsOptional()
  @IsString()
  key_features?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  packaging_type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  material_type_free?: string;

  @IsOptional()
  @IsString()
  ingredients?: string;

  @IsOptional()
  @IsString()
  usage_instruction?: string;

  @IsOptional()
  @IsBoolean()
  is_hypoallergenic?: boolean;

  // ─── Specifications ─────────────────────────────────────

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country_of_origin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  shelf_life?: string;

  // ─── Manufacturer ───────────────────────────────────────

  @IsOptional()
  @IsString()
  @MaxLength(255)
  manufacturer_name?: string;

  @IsOptional()
  @IsString()
  manufacturer_address?: string;

  // ─── Seller & Legal ─────────────────────────────────────

  @IsOptional()
  @IsString()
  @MaxLength(255)
  seller_name?: string;

  @IsOptional()
  @IsString()
  seller_address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  seller_license_no?: string;

  @IsOptional()
  @IsString()
  disclaimer?: string;

  @IsOptional()
  @IsString()
  customer_care_details?: string;

  // ─── Bangladesh Compliance ──────────────────────────────

  @IsOptional()
  @IsBoolean()
  bsti_approved?: boolean;

  @IsOptional()
  @IsBoolean()
  halal_certified?: boolean;

  @IsOptional()
  @IsBoolean()
  vat_applicable?: boolean;

  @IsOptional()
  @IsBoolean()
  made_in_bangladesh?: boolean;

  // ─── Multi-variant mode ────────────────────────────────

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateVariantDto)
  variants?: CreateVariantDto[];
}
