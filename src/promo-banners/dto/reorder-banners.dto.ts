import {
  IsArray,
  IsInt,
  IsEnum,
  ArrayMinSize,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PlacementZone } from '../entities/promo-banner.entity';

class ReorderItem {
  @IsInt()
  @Type(() => Number)
  id: number;

  @IsInt()
  @Type(() => Number)
  sort_order: number;
}

/**
 * Reorder DTO — atomically set sort_order for banners within a placement zone.
 */
export class ReorderBannersDto {
  @IsEnum(PlacementZone, {
    message: `placement_zone must be one of: ${Object.values(PlacementZone).join(', ')}`,
  })
  placement_zone: PlacementZone;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReorderItem)
  items: ReorderItem[];
}
