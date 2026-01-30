export class CreateProductDto {
  name: string;
  description?: string;
  price: number;
  discount_price?: number;
  sku: string;
  category_id: number;
  weight?: number;
}
