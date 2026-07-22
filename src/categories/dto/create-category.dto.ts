import {
  IsString, IsOptional, IsNumber, IsBoolean,
  MaxLength, IsObject, Matches, ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCategoryDto {
  @ApiProperty({ description: 'Category name', example: 'Rice & Grains', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ description: 'URL-friendly slug (auto-generated if omitted)', example: 'rice-grains', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  slug?: string;

  @ApiPropertyOptional({ description: 'Category description', example: 'Premium quality rice and grain products', nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.description !== null)
  @IsString()
  description?: string | null;

  @ApiPropertyOptional({ description: 'Category image URL', example: 'https://example.com/rice.jpg', maxLength: 500, nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.image_url !== null)
  @IsString()
  @MaxLength(500)
  image_url?: string | null;

  @ApiPropertyOptional({ description: 'Parent category ID for nesting', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  parent_id?: number;

  @ApiPropertyOptional({ description: 'Sort order for display', example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  sort_order?: number;

  @ApiPropertyOptional({ description: 'Whether category is active', example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  // ─── UI Customization ──────────────────────────────────────

  @ApiPropertyOptional({ description: 'Icon class name or emoji', example: '🍚', maxLength: 255, nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.icon !== null)
  @IsString()
  @MaxLength(255)
  icon?: string | null;

  @ApiPropertyOptional({ description: 'Banner image URL', example: 'https://example.com/banner.jpg', maxLength: 500, nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.banner_image !== null)
  @IsString()
  @MaxLength(500)
  banner_image?: string | null;

  @ApiPropertyOptional({ description: 'Theme color hex code', example: '#4CAF50', maxLength: 20, nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.theme_color !== null)
  @IsString()
  @MaxLength(20)
  @Matches(/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/, {
    message: 'theme_color must be a valid hex color (e.g., #4CAF50)',
  })
  theme_color?: string | null;

  // ─── Visibility Flags ──────────────────────────────────────

  @ApiPropertyOptional({ description: 'Feature on homepage', example: false })
  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  @ApiPropertyOptional({ description: 'Show in homepage section', example: true })
  @IsOptional()
  @IsBoolean()
  show_in_homepage?: boolean;

  @ApiPropertyOptional({ description: 'Show in navigation menu', example: true })
  @IsOptional()
  @IsBoolean()
  show_in_menu?: boolean;

  // ─── SEO ───────────────────────────────────────────────────

  @ApiPropertyOptional({ description: 'SEO title', example: 'Buy Rice & Grains Online', maxLength: 255, nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.seo_title !== null)
  @IsString()
  @MaxLength(255)
  seo_title?: string | null;

  @ApiPropertyOptional({ description: 'SEO description', example: 'Best rice and grain products at great prices', nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.seo_description !== null)
  @IsString()
  seo_description?: string | null;

  @ApiPropertyOptional({ description: 'SEO keywords', example: 'rice, grains, miniket, basmati', nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.seo_keywords !== null)
  @IsString()
  seo_keywords?: string | null;

  // ─── Metadata ──────────────────────────────────────────────

  @ApiPropertyOptional({ description: 'Additional metadata as key-value pairs', example: { custom_field: 'value' } })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
