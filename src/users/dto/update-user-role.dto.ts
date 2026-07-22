import { IsEnum, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Role } from '../../common/enums/role.enum';

export class UpdateUserRoleDto {
  @ApiProperty({ description: 'New user role', example: Role.MANAGER, enum: Role })
  @IsNotEmpty()
  @IsEnum(Role)
  role: Role;
}
