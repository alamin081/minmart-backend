import { IsOptional, IsString, IsEnum, IsDateString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { BannerTargetType, PlacementZone } from '../entities/promo-banner.entity';

/**
 * Admin banner list query — extends project's standard PaginationQueryDto.
 */
export class QueryPromoBannerDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search by heading or alt text', example: 'summer' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by placement zone', example: PlacementZone.HERO_TOP, enum: PlacementZone })
  @IsOptional()
  @IsEnum(PlacementZone)
  placement_zone?: PlacementZone;

  @ApiPropertyOptional({ description: 'Filter by status', example: 'active', enum: ['active', 'inactive', 'scheduled', 'expired'] })
  @IsOptional()
  @IsString()
  status?: 'active' | 'inactive' | 'scheduled' | 'expired';

  @ApiPropertyOptional({ description: 'Filter by target type', example: BannerTargetType.COLLECTION, enum: BannerTargetType })
  @IsOptional()
  @IsEnum(BannerTargetType)
  target_type?: BannerTargetType;

  @ApiPropertyOptional({ description: 'Filter from date (ISO 8601)', example: '2026-07-01' })
  @IsOptional()
  @IsDateString()
  date_from?: string;

  @ApiPropertyOptional({ description: 'Filter to date (ISO 8601)', example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  date_to?: string;
}
