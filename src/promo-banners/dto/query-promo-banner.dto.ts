import { IsOptional, IsString, IsEnum, IsDateString } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { BannerTargetType, PlacementZone } from '../entities/promo-banner.entity';

/**
 * Admin banner list query — extends project's standard PaginationQueryDto.
 */
export class QueryPromoBannerDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(PlacementZone)
  placement_zone?: PlacementZone;

  @IsOptional()
  @IsString()
  status?: 'active' | 'inactive' | 'scheduled' | 'expired';

  @IsOptional()
  @IsEnum(BannerTargetType)
  target_type?: BannerTargetType;

  @IsOptional()
  @IsDateString()
  date_from?: string;

  @IsOptional()
  @IsDateString()
  date_to?: string;
}
