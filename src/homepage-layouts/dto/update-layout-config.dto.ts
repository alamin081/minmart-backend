import {
  IsEnum, IsOptional, IsBoolean, IsInt, IsObject,
  ValidateNested, Min, Max, IsString,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { LayoutType } from '../entities/homepage-layout-config.entity';

export class LayoutSettingsDto {
  @ApiPropertyOptional({ description: 'Animation type', example: 'slide', enum: ['slide', 'fade', 'zoom', 'none'] })
  @IsOptional()
  @IsString()
  @IsEnum(['slide', 'fade', 'zoom', 'none'], {
    message: 'animation_type must be slide, fade, zoom or none',
  })
  animation_type?: 'slide' | 'fade' | 'zoom' | 'none';

  @ApiPropertyOptional({ description: 'Enable auto-play', example: true })
  @IsOptional()
  @IsBoolean()
  auto_play?: boolean;

  @ApiPropertyOptional({ description: 'Transition speed in ms', example: 3000, minimum: 500, maximum: 20000 })
  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(20000)
  transition_speed?: number;

  @ApiPropertyOptional({ description: 'Gap between items', example: 'medium', enum: ['none', 'small', 'medium', 'large'] })
  @IsOptional()
  @IsString()
  @IsEnum(['none', 'small', 'medium', 'large'], {
    message: 'gap must be none, small, medium or large',
  })
  gap?: 'none' | 'small' | 'medium' | 'large';

  @ApiPropertyOptional({ description: 'Border radius style', example: 'rounded-lg', enum: ['none', 'rounded', 'rounded-lg', 'rounded-2xl', 'rounded-full'] })
  @IsOptional()
  @IsString()
  @IsEnum(['none', 'rounded', 'rounded-lg', 'rounded-2xl', 'rounded-full'], {
    message: 'border_radius must be none, rounded, rounded-lg, rounded-2xl or rounded-full',
  })
  border_radius?: 'none' | 'rounded' | 'rounded-lg' | 'rounded-2xl' | 'rounded-full';

  @ApiPropertyOptional({ description: 'Vertical padding', example: 'py-4', enum: ['none', 'py-2', 'py-4', 'py-6'] })
  @IsOptional()
  @IsString()
  @IsEnum(['none', 'py-2', 'py-4', 'py-6'], {
    message: 'padding_y must be none, py-2, py-4 or py-6',
  })
  padding_y?: 'none' | 'py-2' | 'py-4' | 'py-6';

  @ApiPropertyOptional({ description: 'Mobile display behavior', example: 'scroll', enum: ['stack', 'scroll', 'hide_secondary'] })
  @IsOptional()
  @IsString()
  @IsEnum(['stack', 'scroll', 'hide_secondary'], {
    message: 'mobile_behavior must be stack, scroll or hide_secondary',
  })
  mobile_behavior?: 'stack' | 'scroll' | 'hide_secondary';
}

export class UpdateLayoutConfigDto {
  @ApiPropertyOptional({ description: 'Layout display type', example: LayoutType.CAROUSEL, enum: LayoutType })
  @IsOptional()
  @IsEnum(LayoutType, {
    message: 'Invalid layout_type value',
  })
  layout_type?: LayoutType;

  @ApiPropertyOptional({ description: 'Whether layout is active', example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ description: 'Layout display settings', type: () => LayoutSettingsDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => LayoutSettingsDto)
  settings?: LayoutSettingsDto;
}
