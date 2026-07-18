import {
  IsString, IsOptional, IsNumber, IsBoolean,
  MaxLength, IsObject, Matches, ValidateIf,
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
  @ValidateIf((o) => o.description !== null)
  @IsString()
  description?: string | null;

  @IsOptional()
  @ValidateIf((o) => o.image_url !== null)
  @IsString()
  @MaxLength(500)
  image_url?: string | null;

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
  @ValidateIf((o) => o.icon !== null)
  @IsString()
  @MaxLength(255)
  icon?: string | null;

  @IsOptional()
  @ValidateIf((o) => o.banner_image !== null)
  @IsString()
  @MaxLength(500)
  banner_image?: string | null;

  @IsOptional()
  @ValidateIf((o) => o.theme_color !== null)
  @IsString()
  @MaxLength(20)
  @Matches(/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/, {
    message: 'theme_color must be a valid hex color (e.g., #4CAF50)',
  })
  theme_color?: string | null;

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
  @ValidateIf((o) => o.seo_title !== null)
  @IsString()
  @MaxLength(255)
  seo_title?: string | null;

  @IsOptional()
  @ValidateIf((o) => o.seo_description !== null)
  @IsString()
  seo_description?: string | null;

  @IsOptional()
  @ValidateIf((o) => o.seo_keywords !== null)
  @IsString()
  seo_keywords?: string | null;

  // ─── Metadata ──────────────────────────────────────────────

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
