import { IsOptional, IsEnum, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { Role } from '../../common/enums/role.enum';
import { AccountStatus } from '../../common/enums/account-status.enum';

/**
 * Query params for the admin user list.
 *
 * Must be a real class, not `PaginationQueryDto & { ... }`. An
 * intersection type is erased to `Object` in the emitted
 * design:paramtypes metadata, so ValidationPipe skips the parameter
 * entirely — page/limit/sortOrder included.
 */
export class UserQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search by name, email or phone' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by role', enum: Role })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({ description: 'Filter by account status', enum: AccountStatus })
  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;
}
