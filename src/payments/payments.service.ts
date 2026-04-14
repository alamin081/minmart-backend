import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import * as SSLCommerzPayment from 'sslcommerz-lts';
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
    @InjectDataSource() private readonly dataSource: DataSource,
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

    const storeId = this.configService.get<string>('SSLCOMMERZ_STORE_ID');
    const storePassword = this.configService.get<string>('SSLCOMMERZ_STORE_PASSWORD');
    const isLive = this.configService.get<string>('SSLCOMMERZ_IS_LIVE') === 'true';

    try {
      const sslcz = new SSLCommerzPayment(storeId, storePassword, isLive);
      const apiResponse = await sslcz.init(sslData);

      if (apiResponse?.GatewayPageURL) {
        payment.gateway_url = apiResponse.GatewayPageURL;
        payment.gateway_response = apiResponse;
        await this.paymentRepo.save(payment);

        return {
          message: 'Payment initiated',
          payment_url: payment.gateway_url,
          transaction_id: transactionId,
        };
      } else {
        throw new BadRequestException('Failed to initiate payment gateway');
      }
    } catch (error) {
      this.logger.error(`SSLCommerz init failed: ${error.message}`, error.stack);
      throw new BadRequestException('Failed to process payment initiation');
    }
  }

  /**
   * Handle payment success callback (IPN)
   */
  async handleSuccess(body: any) {
    const { tran_id, val_id, amount, status: gatewayStatus } = body;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const payment = await queryRunner.manager.findOne(Payment, {
        where: { transaction_id: tran_id },
        relations: ['order'],
      });

      if (!payment) {
        this.logger.warn(`Payment not found for transaction: ${tran_id}`);
        throw new NotFoundException('Payment not found');
      }

      // Idempotent: skip if already processed
      if (payment.status === PaymentStatus.SUCCESS) {
        await queryRunner.rollbackTransaction();
        return { message: 'Payment already processed' };
      }

      payment.status = PaymentStatus.SUCCESS;
      payment.paid_at = new Date();
      payment.gateway_response = body;
      await queryRunner.manager.save(Payment, payment);

      // Update order status to CONFIRMED
      const order = payment.order;
      order.status = OrderStatus.CONFIRMED;
      await queryRunner.manager.save(Order, order);

      await queryRunner.commitTransaction();

      this.eventEmitter.emit('payment.success', {
        orderId: order.id,
        orderNumber: order.order_number,
        transactionId: tran_id,
        amount: Number(amount),
      });

      this.logger.log(`Payment successful: ${tran_id} for order ${order.order_number}`);

      return { message: 'Payment processed successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Payment success handling failed: ${error.message}`, error.stack);
      throw error;
    } finally {
      await queryRunner.release();
    }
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
