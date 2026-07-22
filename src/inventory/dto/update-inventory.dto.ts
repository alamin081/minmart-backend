import { IsOptional, IsNumber, Min, IsIn } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateInventoryDto {
  @ApiPropertyOptional({ description: 'Available stock quantity', example: 50, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  stock?: number;

  @ApiPropertyOptional({ description: 'Reserved stock quantity', example: 5, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  reservedStock?: number;

  @ApiPropertyOptional({ description: 'Stock status', example: 'IN_STOCK', enum: ['IN_STOCK', 'OUT_OF_STOCK', 'LOW_STOCK'] })
  @IsOptional()
  @IsIn(['IN_STOCK', 'OUT_OF_STOCK', 'LOW_STOCK'])
  status?: string;
}
