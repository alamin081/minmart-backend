import { IsBoolean, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class VerifySegmentDto {
  @ApiProperty({ description: 'Whether to approve or reject the segment request', example: true })
  @IsBoolean()
  @IsNotEmpty()
  approve: boolean;
}
