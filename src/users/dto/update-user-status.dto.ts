import { IsEnum, IsNotEmpty } from 'class-validator';
import { AccountStatus } from '../../common/enums/account-status.enum';

export class UpdateUserStatusDto {
  @IsNotEmpty()
  @IsEnum(AccountStatus)
  status: AccountStatus;
}
