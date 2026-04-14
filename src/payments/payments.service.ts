import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Payment } from './entities/payment.entity';
import { Order } from '../orders/entities/order.entity';
import { PaymentStatus } from '../common/enums/payment-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepo: Repository<Payment>,
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    private readonly configService: ConfigService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Initiate SSLCommerz payment session
   */
  async initiatePayment(orderId: number, userId: number) {
    const order = await this.orderRepo.findOne({
      where: { id: orderId, user: { id: userId } },
      relations: ['user'],
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException('Payment can only be initiated for pending orders');
    }

    // Check for existing pending payment
    const existingPayment = await this.paymentRepo.findOne({
      where: { order: { id: orderId } },
    });

    if (existingPayment && existingPayment.status === PaymentStatus.SUCCESS) {
      throw new BadRequestException('Payment already completed for this order');
    }

    const transactionId = `TXN-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    // Create payment record
    const payment = this.paymentRepo.create({
      order,
      transaction_id: transactionId,
      amount: Number(order.final_amount),
      currency: 'BDT',
      status: PaymentStatus.PENDING,
      payment_method: order.payment_method,
    });

    await this.paymentRepo.save(payment);

    // SSLCommerz payment data
    const sslData = {
      store_id: this.configService.get('SSLCOMMERZ_STORE_ID'),
      store_passwd: this.configService.get('SSLCOMMERZ_STORE_PASSWORD'),
      total_amount: Number(order.final_amount),
      currency: 'BDT',
      tran_id: transactionId,
      success_url: this.configService.get('SSLCOMMERZ_SUCCESS_URL'),
      fail_url: this.configService.get('SSLCOMMERZ_FAIL_URL'),
      cancel_url: this.configService.get('SSLCOMMERZ_CANCEL_URL'),
      ipn_url: this.configService.get('SSLCOMMERZ_IPN_URL'),
      cus_name: order.user?.full_name || 'Customer',
      cus_email: order.shipping_email || 'customer@minmart.com',
      cus_phone: order.shipping_phone,
      cus_add1: order.shipping_address,
      shipping_method: 'Courier',
      product_name: `MinMart Order #${order.order_number}`,
      product_category: 'General',
      product_profile: 'general',
    };

    // In sandbox mode, return mock gateway URL
    const isSandbox = this.configService.get('SSLCOMMERZ_IS_SANDBOX') === 'true';

    if (isSandbox) {
      // Simulate SSLCommerz response
      payment.gateway_url = `https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=pay&SESSIONKEY=${transactionId}`;
      payment.gateway_response = { sessionkey: transactionId, status: 'SUCCESS' };
      await this.paymentRepo.save(payment);

      return {
        message: 'Payment initiated (sandbox mode)',
        payment_url: payment.gateway_url,
        transaction_id: transactionId,
      };
    }

    // TODO: Actual SSLCommerz API call for production
    // const SSLCommerzPayment = require('sslcommerz-lts');
    // const sslcz = new SSLCommerzPayment(storeId, storePassword, isSandbox);
    // const apiResponse = await sslcz.init(sslData);

    return {
      message: 'Payment initiated',
      payment_url: payment.gateway_url,
      transaction_id: transactionId,
    };
  }

  /**
   * Handle payment success callback (IPN)
   */
  async handleSuccess(body: any) {
    const { tran_id, val_id, amount, status: gatewayStatus } = body;

    const payment = await this.paymentRepo.findOne({
      where: { transaction_id: tran_id },
      relations: ['order'],
    });

    if (!payment) {
      this.logger.warn(`Payment not found for transaction: ${tran_id}`);
      throw new NotFoundException('Payment not found');
    }

    // Idempotent: skip if already processed
    if (payment.status === PaymentStatus.SUCCESS) {
      return { message: 'Payment already processed' };
    }

    payment.status = PaymentStatus.SUCCESS;
    payment.paid_at = new Date();
    payment.gateway_response = body;
    await this.paymentRepo.save(payment);

    // Update order status to CONFIRMED
    const order = payment.order;
    order.status = OrderStatus.CONFIRMED;
    await this.orderRepo.save(order);

    this.eventEmitter.emit('payment.success', {
      orderId: order.id,
      orderNumber: order.order_number,
      transactionId: tran_id,
      amount: Number(amount),
    });

    this.logger.log(`Payment successful: ${tran_id} for order ${order.order_number}`);

    return { message: 'Payment processed successfully' };
  }

  /**
   * Handle payment failure
   */
  async handleFailure(body: any) {
    const { tran_id } = body;

    const payment = await this.paymentRepo.findOne({
      where: { transaction_id: tran_id },
    });

    if (payment && payment.status === PaymentStatus.PENDING) {
      payment.status = PaymentStatus.FAILED;
      payment.gateway_response = body;
      await this.paymentRepo.save(payment);
    }

    return { message: 'Payment failure recorded' };
  }

  /**
   * Handle payment cancellation
   */
  async handleCancel(body: any) {
    const { tran_id } = body;

    const payment = await this.paymentRepo.findOne({
      where: { transaction_id: tran_id },
    });

    if (payment && payment.status === PaymentStatus.PENDING) {
      payment.status = PaymentStatus.CANCELLED;
      payment.gateway_response = body;
      await this.paymentRepo.save(payment);
    }

    return { message: 'Payment cancellation recorded' };
  }

  /**
   * Get payment by order ID
   */
  async getByOrderId(orderId: number): Promise<Payment> {
    const payment = await this.paymentRepo.findOne({
      where: { order: { id: orderId } },
      relations: ['order'],
    });

    if (!payment) {
      throw new NotFoundException('Payment not found for this order');
    }

    return payment;
  }
}
