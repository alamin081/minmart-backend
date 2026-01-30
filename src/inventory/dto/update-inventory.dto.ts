export class UpdateInventoryDto {
  stock?: number;
  reserved_stock?: number;
  status?: 'IN_STOCK' | 'OUT_OF_STOCK';
}
