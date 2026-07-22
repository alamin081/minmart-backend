import { IsEnum, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { AccountStatus } from '../../common/enums/account-status.enum';

export class UpdateUserStatusDto {
  @ApiProperty({ description: 'New account status', example: AccountStatus.ACTIVE, enum: AccountStatus })
  @IsNotEmpty()
  @IsEnum(AccountStatus)
  status: AccountStatus;
}
