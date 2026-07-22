import {
  IsArray, IsInt, IsEnum, ArrayMinSize, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { PlacementZone } from '../entities/promo-banner.entity';

class ReorderItem {
  @ApiProperty({ description: 'Banner ID', example: 1 })
  @IsInt()
  @Type(() => Number)
  id: number;

  @ApiProperty({ description: 'New sort order position', example: 0 })
  @IsInt()
  @Type(() => Number)
  sort_order: number;
}

/**
 * Reorder DTO — atomically set sort_order for banners within a placement zone.
 */
export class ReorderBannersDto {
  @ApiProperty({ description: 'Placement zone to reorder', example: PlacementZone.HERO_TOP, enum: PlacementZone })
  @IsEnum(PlacementZone, {
    message: `placement_zone must be one of: ${Object.values(PlacementZone).join(', ')}`,
  })
  placement_zone: PlacementZone;

  @ApiProperty({ description: 'Ordered list of banner IDs with sort positions', type: () => ReorderItem, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReorderItem)
  items: ReorderItem[];
}
