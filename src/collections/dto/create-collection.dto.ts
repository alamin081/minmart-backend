import {
  IsString, IsOptional, IsBoolean, IsNumber, IsIn,
  IsObject, MaxLength, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CollectionRules } from '../interfaces/collection-rules.interface';

export class CreateCollectionDto {
  @IsString()
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  slug?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsIn(['manual', 'auto'])
  type: 'manual' | 'auto';

  @IsOptional()
  @IsObject()
  rules?: CollectionRules;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  image_url?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  display_order?: number;
}
