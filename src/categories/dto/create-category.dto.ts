import {
  IsString, IsOptional, IsNumber, IsBoolean,
  MaxLength, IsObject, Matches,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateCategoryDto {
  @IsString()
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  slug?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  image_url?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  parent_id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  sort_order?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  // ─── UI Customization ──────────────────────────────────────

  @IsOptional()
  @IsString()
  @MaxLength(255)
  icon?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  banner_image?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @Matches(/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/, {
    message: 'theme_color must be a valid hex color (e.g., #4CAF50)',
  })
  theme_color?: string;

  // ─── Visibility Flags ──────────────────────────────────────

  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  @IsOptional()
  @IsBoolean()
  show_in_homepage?: boolean;

  @IsOptional()
  @IsBoolean()
  show_in_menu?: boolean;

  // ─── SEO ───────────────────────────────────────────────────

  @IsOptional()
  @IsString()
  @MaxLength(255)
  seo_title?: string;

  @IsOptional()
  @IsString()
  seo_description?: string;

  @IsOptional()
  @IsString()
  seo_keywords?: string;

  // ─── Metadata ──────────────────────────────────────────────

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
