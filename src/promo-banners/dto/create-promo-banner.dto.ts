import {
  IsString,
  IsOptional,
  IsEnum,
  IsInt,
  IsBoolean,
  IsUrl,
  IsDateString,
  MaxLength,
  ValidateIf,
  IsNotEmpty,
} from 'class-validator';
import { Type } from 'class-transformer';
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

  @IsOptional()
  @IsString()
  @MaxLength(255)
  heading?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  sub_heading?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  alt_text?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  cta_text?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  cta_color?: string;

  // ─── Target ───────────────────────────────────────────────────

  @IsEnum(BannerTargetType, {
    message: `target_type must be one of: ${Object.values(BannerTargetType).join(', ')}`,
  })
  target_type: BannerTargetType = BannerTargetType.NONE;

  /** Required when target_type = 'collection' */
  @ValidateIf((o) => o.target_type === BannerTargetType.COLLECTION)
  @IsNotEmpty({ message: 'collection_id is required when target_type is "collection"' })
  @IsInt()
  @Type(() => Number)
  @ValidateIf((o) => o.target_type !== BannerTargetType.COLLECTION, { each: false })
  collection_id?: number;

  /** Required when target_type = 'category' */
  @ValidateIf((o) => o.target_type === BannerTargetType.CATEGORY)
  @IsNotEmpty({ message: 'category_id is required when target_type is "category"' })
  @IsInt()
  @Type(() => Number)
  category_id?: number;

  /** Required when target_type = 'product' */
  @ValidateIf((o) => o.target_type === BannerTargetType.PRODUCT)
  @IsNotEmpty({ message: 'product_id is required when target_type is "product"' })
  @IsInt()
  @Type(() => Number)
  product_id?: number;

  /** Required when target_type = 'external_url' */
  @ValidateIf((o) => o.target_type === BannerTargetType.EXTERNAL_URL)
  @IsNotEmpty({ message: 'target_url is required when target_type is "external_url"' })
  @IsUrl({}, { message: 'target_url must be a valid URL' })
  target_url?: string;

  // ─── Display ──────────────────────────────────────────────────

  @IsOptional()
  @IsEnum(PlacementZone, {
    message: `placement_zone must be one of: ${Object.values(PlacementZone).join(', ')}`,
  })
  placement_zone?: PlacementZone = PlacementZone.HERO_TOP;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  // ─── Scheduling ───────────────────────────────────────────────

  @IsOptional()
  @IsDateString({}, { message: 'start_at must be a valid ISO 8601 date string' })
  start_at?: string;

  @IsOptional()
  @IsDateString({}, { message: 'end_at must be a valid ISO 8601 date string' })
  end_at?: string;
}
