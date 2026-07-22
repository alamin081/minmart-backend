import {
  IsString, IsOptional, IsEnum, IsInt, IsBoolean,
  IsUrl, IsDateString, MaxLength, ValidateIf, IsNotEmpty,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BannerTargetType, PlacementZone } from '../entities/promo-banner.entity';

/**
 * DTO for creating a promo banner.
 *
 * Cross-field validation rules:
 * - target_type='collection' → collection_id required, others null
 * - target_type='category'   → category_id required, others null
 * - target_type='product'    → product_id required, others null
 * - target_type='external_url' → target_url required (@IsUrl), others null
 * - target_type='none'       → all target fields must be null
 */
export class CreatePromoBannerDto {
  // ─── Content ──────────────────────────────────────────────────

  @ApiPropertyOptional({ description: 'Banner heading text', example: 'Summer Sale!', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  heading?: string;

  @ApiPropertyOptional({ description: 'Sub-heading text', example: 'Up to 50% off on selected items', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  sub_heading?: string;

  @ApiPropertyOptional({ description: 'Image alt text for accessibility', example: 'Summer sale promotional banner', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  alt_text?: string;

  @ApiPropertyOptional({ description: 'Call-to-action button text', example: 'Shop Now', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  cta_text?: string;

  @ApiPropertyOptional({ description: 'CTA button color', example: '#FF5722', maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cta_color?: string;

  // ─── Target ───────────────────────────────────────────────────

  @ApiProperty({ description: 'What the banner links to when clicked', example: BannerTargetType.COLLECTION, enum: BannerTargetType, default: BannerTargetType.NONE })
  @IsEnum(BannerTargetType, {
    message: `target_type must be one of: ${Object.values(BannerTargetType).join(', ')}`,
  })
  target_type: BannerTargetType = BannerTargetType.NONE;

  /** Required when target_type = 'collection' */
  @ApiPropertyOptional({ description: 'Collection ID (required when target_type=collection)', example: 3 })
  @ValidateIf((o) => o.target_type === BannerTargetType.COLLECTION)
  @IsNotEmpty({ message: 'collection_id is required when target_type is "collection"' })
  @IsInt()
  @Type(() => Number)
  @ValidateIf((o) => o.target_type !== BannerTargetType.COLLECTION, { each: false })
  collection_id?: number;

  /** Required when target_type = 'category' */
  @ApiPropertyOptional({ description: 'Category ID (required when target_type=category)', example: 5 })
  @ValidateIf((o) => o.target_type === BannerTargetType.CATEGORY)
  @IsNotEmpty({ message: 'category_id is required when target_type is "category"' })
  @IsInt()
  @Type(() => Number)
  category_id?: number;

  /** Required when target_type = 'product' */
  @ApiPropertyOptional({ description: 'Product ID (required when target_type=product)', example: 12 })
  @ValidateIf((o) => o.target_type === BannerTargetType.PRODUCT)
  @IsNotEmpty({ message: 'product_id is required when target_type is "product"' })
  @IsInt()
  @Type(() => Number)
  product_id?: number;

  /** Required when target_type = 'external_url' */
  @ApiPropertyOptional({ description: 'External URL (required when target_type=external_url)', example: 'https://example.com/promo' })
  @ValidateIf((o) => o.target_type === BannerTargetType.EXTERNAL_URL)
  @IsNotEmpty({ message: 'target_url is required when target_type is "external_url"' })
  @IsUrl({}, { message: 'target_url must be a valid URL' })
  target_url?: string;

  // ─── Display ──────────────────────────────────────────────────

  @ApiPropertyOptional({ description: 'Placement zone on the storefront', example: PlacementZone.HERO_TOP, enum: PlacementZone, default: PlacementZone.HERO_TOP })
  @IsOptional()
  @IsEnum(PlacementZone, {
    message: `placement_zone must be one of: ${Object.values(PlacementZone).join(', ')}`,
  })
  placement_zone?: PlacementZone = PlacementZone.HERO_TOP;

  @ApiPropertyOptional({ description: 'Sort order within zone', example: 0 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  sort_order?: number;

  @ApiPropertyOptional({ description: 'Whether banner is active', example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  // ─── Scheduling ───────────────────────────────────────────────

  @ApiPropertyOptional({ description: 'Schedule start date (ISO 8601)', example: '2026-07-01T00:00:00.000Z' })
  @IsOptional()
  @IsDateString({}, { message: 'start_at must be a valid ISO 8601 date string' })
  start_at?: string;

  @ApiPropertyOptional({ description: 'Schedule end date (ISO 8601)', example: '2026-08-31T23:59:59.000Z' })
  @IsOptional()
  @IsDateString({}, { message: 'end_at must be a valid ISO 8601 date string' })
  end_at?: string;
}
