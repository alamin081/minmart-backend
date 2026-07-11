import {
  IsEnum,
  IsOptional,
  IsBoolean,
  IsInt,
  IsObject,
  ValidateNested,
  Min,
  Max,
  IsString,
} from 'class-validator';
import { Type } from 'class-transformer';
import { LayoutType } from '../entities/homepage-layout-config.entity';

export class LayoutSettingsDto {
  @IsOptional()
  @IsString()
  @IsEnum(['slide', 'fade', 'zoom', 'none'], {
    message: 'animation_type must be slide, fade, zoom or none',
  })
  animation_type?: 'slide' | 'fade' | 'zoom' | 'none';

  @IsOptional()
  @IsBoolean()
  auto_play?: boolean;

  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(20000)
  transition_speed?: number;

  @IsOptional()
  @IsString()
  @IsEnum(['none', 'small', 'medium', 'large'], {
    message: 'gap must be none, small, medium or large',
  })
  gap?: 'none' | 'small' | 'medium' | 'large';

  @IsOptional()
  @IsString()
  @IsEnum(['none', 'rounded', 'rounded-lg', 'rounded-2xl', 'rounded-full'], {
    message: 'border_radius must be none, rounded, rounded-lg, rounded-2xl or rounded-full',
  })
  border_radius?: 'none' | 'rounded' | 'rounded-lg' | 'rounded-2xl' | 'rounded-full';

  @IsOptional()
  @IsString()
  @IsEnum(['none', 'py-2', 'py-4', 'py-6'], {
    message: 'padding_y must be none, py-2, py-4 or py-6',
  })
  padding_y?: 'none' | 'py-2' | 'py-4' | 'py-6';

  @IsOptional()
  @IsString()
  @IsEnum(['stack', 'scroll', 'hide_secondary'], {
    message: 'mobile_behavior must be stack, scroll or hide_secondary',
  })
  mobile_behavior?: 'stack' | 'scroll' | 'hide_secondary';
}

export class UpdateLayoutConfigDto {
  @IsOptional()
  @IsEnum(LayoutType, {
    message: 'Invalid layout_type value',
  })
  layout_type?: LayoutType;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => LayoutSettingsDto)
  settings?: LayoutSettingsDto;
}
