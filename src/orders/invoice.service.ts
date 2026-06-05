import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order } from './entities/order.entity';
import { OrderItemSnapshot } from './interfaces/order-item-snapshot.interface';

/**
 * InvoiceService — Generates invoice data from SNAPSHOT fields only.
 * NEVER queries product/variant tables for display data.
 * Even if a product is deleted, invoices remain accurate.
 */
@Injectable()
export class InvoiceService {
  private readonly logger = new Logger(InvoiceService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
  ) {}

  /**
   * Generate a complete invoice from snapshot data.
   * Returns structured JSON suitable for rendering or PDF generation.
   */
  async generateInvoice(orderId: number): Promise<any> {
    const order = await this.orderRepo.findOne({
      where: { id: orderId },
      relations: ['items', 'user', 'status_history'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    // Build line items from SNAPSHOT fields only — no product/variant queries
    const lineItems: OrderItemSnapshot[] = order.items.map((item) => ({
      product_name: item.product_name,
      product_slug: item.product_slug || '',
      product_image_url: item.product_image_url || null,

      variant_name: item.variant_name || null,
      variant_sku: item.variant_sku || '',
      variant_unit: item.variant_unit || null,
      variant_quantity: item.variant_quantity ? Number(item.variant_quantity) : null,
      variant_attributes: item.variant_attributes || [],

      quantity: item.quantity,
      unit_price: Number(item.unit_price),
      compare_at_price: item.compare_at_price ? Number(item.compare_at_price) : null,
      discount_applied: Number(item.discount_applied || 0),
      tax_amount: Number(item.tax_amount || 0),
      total_price: Number(item.total_price),
    }));

    // Price breakdown
    const subtotal = lineItems.reduce((sum, item) => sum + (Number(item.unit_price) * item.quantity), 0);
    const totalDiscount = lineItems.reduce((sum, item) => sum + item.discount_applied, 0);
    const totalTax = lineItems.reduce((sum, item) => sum + item.tax_amount, 0);

    return {
      // Invoice metadata
      invoice_number: `INV-${order.order_number}`,
      order_number: order.order_number,
      order_date: order.created_at,
      order_status: order.status,

      // Customer
      customer: order.user ? {
        id: order.user.id,
        name: order.user.full_name || 'Customer',
        email: order.user.email,
        phone: order.user.phone,
      } : null,

      // Shipping
      shipping: {
        address: order.shipping_address,
        phone: order.shipping_phone,
        email: order.shipping_email || null,
      },

      // Line items (from snapshots)
      items: lineItems,

      // Price breakdown
      pricing: {
        subtotal: Math.round(subtotal * 100) / 100,
        discount: Math.round(totalDiscount * 100) / 100,
        tax: Math.round(totalTax * 100) / 100,
        delivery_charge: Number(order.delivery_charge || 0),
        total: Number(order.final_amount),
      },

      // Payment
      payment: {
        method: order.payment_method,
        coupon_code: order.coupon_code || null,
      },

      // Notes
      notes: order.notes || null,
    };
  }
}
