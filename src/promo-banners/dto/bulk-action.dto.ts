import { IsArray, IsInt, IsEnum, ArrayMinSize } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Bulk action DTO — enable, disable, or soft-delete multiple banners.
 */
export class BulkBannerActionDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsInt({ each: true })
  @Type(() => Number)
  ids: number[];

  @IsEnum(['enable', 'disable', 'delete'], {
    message: 'action must be one of: enable, disable, delete',
  })
  action: 'enable' | 'disable' | 'delete';
}
