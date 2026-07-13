import { IsOptional, IsNumber, Min, IsIn } from 'class-validator';

export class UpdateInventoryDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  stock?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  reservedStock?: number;

  @IsOptional()
  @IsIn(['IN_STOCK', 'OUT_OF_STOCK', 'LOW_STOCK'])
  status?: string;
}
