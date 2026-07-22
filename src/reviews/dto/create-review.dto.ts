import { IsNotEmpty, IsNumber, IsOptional, IsString, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateReviewDto {
  @ApiProperty({ description: 'Product ID to review', example: 1 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  product_id: number;

  @ApiProperty({ description: 'Rating from 1 to 5', example: 4, minimum: 1, maximum: 5 })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiPropertyOptional({ description: 'Review comment', example: 'Great quality rice, will buy again!' })
  @IsOptional()
  @IsString()
  comment?: string;
}
