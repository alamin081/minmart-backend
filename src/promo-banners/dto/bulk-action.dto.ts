import { IsArray, IsInt, IsEnum, ArrayMinSize } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Bulk action DTO — enable, disable, or soft-delete multiple banners.
 */
export class BulkBannerActionDto {
  @ApiProperty({ description: 'Banner IDs to act on', example: [1, 2, 3], type: [Number] })
  @IsArray()
  @ArrayMinSize(1)
  @IsInt({ each: true })
  @Type(() => Number)
  ids: number[];

  @ApiProperty({ description: 'Action to perform', example: 'enable', enum: ['enable', 'disable', 'delete'] })
  @IsEnum(['enable', 'disable', 'delete'], {
    message: 'action must be one of: enable, disable, delete',
  })
  action: 'enable' | 'disable' | 'delete';
}
