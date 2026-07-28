import { IsString, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * DTO for updating an existing custom attribute.
 */
export class UpdateCustomAttributeDto {
  @ApiPropertyOptional({ example: 'Nutrition Info' })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiPropertyOptional({ example: '{"calories": "250", "fat": "12g"}' })
  @IsOptional()
  @IsString()
  value?: string;
}
