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
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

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

  @IsNotEmpty({ message: 'At least one variant is required.' })
  @IsArray()
  @ArrayMinSize(1, { message: 'At least one variant is required.' })
  @ValidateNested({ each: true })
  @Type(() => CreateVariantDto)
  variants: CreateVariantDto[];
}
