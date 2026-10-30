/**
 * Structure for the variant_attributes JSONB column in order_items.
 * Captures the full attribute snapshot at order time.
 *
 * Example:
 * [
 *   { name: "Size", value: "Large" },
 *   { name: "Color", value: "Red" },
 *   { name: "Material", value: "Cotton" }
 * ]
 */
export interface VariantAttributeSnapshot {
  name: string;
  value: string;
}

/**
 * Complete snapshot of an order line item.
 * Used by InvoiceService — all data needed to render an invoice
 * WITHOUT querying product/variant tables.
 */
export interface OrderItemSnapshot {
  // Product info
  product_name: string;
  product_slug: string;
  product_image_url: string | null;

  // Variant info
  variant_name: string | null;
  variant_sku: string;
  variant_unit: string | null;
  variant_quantity: number | null;
  variant_attributes: VariantAttributeSnapshot[];

  // Pricing (all at time of order)
  unit_price: number;
  compare_at_price: number | null;
  discount_applied: number;
  tax_amount: number;
  total_price: number;

  // Order quantity
  quantity: number;
}

/**
 * Shape returned by InvoiceService.generateInvoice().
 * Built entirely from order snapshot fields — never from live
 * product/variant rows — so it stays correct after a product is deleted.
 */
export interface Invoice {
  invoice_number: string;
  order_number: string;
  order_date: Date;
  order_status: string;
  customer: {
    id: number;
    name: string;
    email: string;
    phone: string;
  } | null;
  shipping: {
    address: string;
    phone: string;
    email: string | null;
  };
  items: OrderItemSnapshot[];
  pricing: {
    subtotal: number;
    discount: number;
    tax: number;
    delivery_charge: number;
    total: number;
  };
  payment: {
    method: string;
    coupon_code: string | null;
  };
  notes: string | null;
}
