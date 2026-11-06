import { Payment } from './entities/payment.entity';
import { PaymentStatus } from '../common/enums/payment-status.enum';

/**
 * A payment as the paying customer sees it (T0, ACR-010): what happened
 * and when, plus the customer's own transaction reference (needed for
 * support and disputes). `gateway_response` (raw SSLCommerz data),
 * `gateway_url`, the row id and the nested order and user stay staff-only.
 */
export interface CustomerPaymentView {
  status: PaymentStatus;
  transaction_id: string | null;
  payment_method: string | null;
  amount: number;
  currency: string;
  paid_at: Date | null;
  created_at: Date;
}

export function toCustomerPayment(payment: Payment): CustomerPaymentView {
  return {
    status: payment.status,
    transaction_id: payment.transaction_id ?? null,
    payment_method: payment.payment_method ?? null,
    amount: Number(payment.amount),
    currency: payment.currency,
    paid_at: payment.paid_at ?? null,
    created_at: payment.created_at,
  };
}
