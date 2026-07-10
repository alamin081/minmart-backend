import { IsBoolean, IsNotEmpty } from 'class-validator';

export class VerifySegmentDto {
  @IsBoolean()
  @IsNotEmpty()
  approve: boolean;
}
