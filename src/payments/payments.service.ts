import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, QueryFailedError } from 'typeorm';
import * as SSLCommerzPayment from 'sslcommerz-lts';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Payment } from './entities/payment.entity';
import { Order } from '../orders/entities/order.entity';
import { PaymentStatus } from '../common/enums/payment-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { SslCommerzCallbackBody } from './interfaces/sslcommerz-callback.interface';
import {
  SslCommerzValidationResponse,
  SSLCOMMERZ_VALID_STATUSES,
  SAFE_GATEWAY_TOKEN,
} from './interfaces/sslcommerz-validation.interface';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { canAccessOwnedResource, isStaffRole } from '../common/helpers/ownership.helper';
import { CustomerPaymentView, toCustomerPayment } from './payment-views';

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
   * One place that builds the gateway client, so init and validate can
   * never end up pointing at different environments (sandbox vs live).
   */
  private createGatewayClient(): InstanceType<typeof SSLCommerzPayment> {
    const storeId = this.configService.get<string>('SSLCOMMERZ_STORE_ID');
    const storePassword = this.configService.get<string>('SSLCOMMERZ_STORE_PASSWORD');
    const isLive = this.configService.get<string>('SSLCOMMERZ_IS_LIVE') === 'true';
    return new SSLCommerzPayment(storeId, storePassword, isLive);
  }

  /** Mint a transaction id for one attempt. Never reused across attempts. */
  private generateTransactionId(): string {
    return `TXN-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  }

  /**
   * Compare two money values to the paisa.
   *
   * Amounts cross the wire as strings and come back from Postgres
   * numeric as strings too, so a === on the raw values would reject
   * '500' vs '500.00'. Anything that is not a finite number compares
   * false, so a malformed amount can never pass as equal.
   */
  private amountsMatch(a: unknown, b: unknown): boolean {
    const left = Number(a);
    const right = Number(b);
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      return false;
    }
    return Math.round(left * 100) === Math.round(right * 100);
  }

  /**
   * Initiate an SSLCommerz payment session, or start a fresh attempt on
   * an order whose previous attempt did not succeed.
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

    // ── Claim this order's single payment row ────────────────────
    //
    // payments.order_id carries a UNIQUE constraint
    // (REL_b2f7b823a21562eeca20e72b00), so an order has at most one
    // payment row for its whole life. A retry therefore RESETS that row
    // rather than inserting a second one, which previously raised a
    // unique-violation 500 and left customers unable to retry.
    //
    // The row is claimed under a pessimistic write lock so two
    // simultaneous retries serialise: the second waits, sees the first
    // one's result, and mints its own transaction id. Only the newest
    // transaction id survives in the row, so a late callback quoting an
    // older one finds nothing and is refused.
    const transactionId = this.generateTransactionId();
    const payment = await this.claimPaymentForAttempt(orderId, transactionId, order);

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

    try {
      // The new transaction id is already committed above, so a callback
      // that arrives the instant the gateway page opens will find it.
      const sslcz = this.createGatewayClient();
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
   * Reserve this order's one payment row for a fresh attempt, under a
   * row lock, and return it with the new transaction id committed.
   *
   * Existing row:
   *   SUCCESS or REFUNDED → refused; money has already moved.
   *   PENDING / FAILED / CANCELLED → reset to PENDING with the new
   *   transaction id, and the previous attempt's gateway artefacts
   *   cleared so no stale URL or response can be mistaken for this one.
   * No row: inserted. Two racing inserts are resolved by the UNIQUE
   * constraint — the loser re-reads and takes the locked path.
   */
  private async claimPaymentForAttempt(
    orderId: number,
    transactionId: string,
    order: Order,
  ): Promise<Payment> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const existing = await queryRunner.manager.findOne(Payment, {
        where: { order: { id: orderId } },
        lock: { mode: 'pessimistic_write' },
      });

      if (existing) {
        if (existing.status === PaymentStatus.SUCCESS) {
          throw new BadRequestException('Payment already completed for this order');
        }

        if (existing.status === PaymentStatus.REFUNDED) {
          throw new BadRequestException('This order has been refunded and cannot be paid again');
        }

        this.logger.log(
          `Retrying payment for order ${orderId}: ${existing.transaction_id} (${existing.status}) -> ${transactionId}`,
        );

        existing.transaction_id = transactionId;
        existing.status = PaymentStatus.PENDING;
        existing.amount = Number(order.final_amount);
        existing.currency = 'BDT';
        existing.payment_method = order.payment_method;
        // Drop the previous attempt's artefacts.
        existing.gateway_url = null as unknown as string;
        existing.gateway_response = null;
        existing.paid_at = null as unknown as Date;

        const saved = await queryRunner.manager.save(Payment, existing);
        await queryRunner.commitTransaction();
        return saved;
      }

      const created = queryRunner.manager.create(Payment, {
        order,
        transaction_id: transactionId,
        amount: Number(order.final_amount),
        currency: 'BDT',
        status: PaymentStatus.PENDING,
        payment_method: order.payment_method,
      });

      const saved = await queryRunner.manager.save(Payment, created);
      await queryRunner.commitTransaction();
      return saved;
    } catch (error) {
      await queryRunner.rollbackTransaction();

      // Lost an insert race: the row now exists, so take the locked
      // update path. Retried once only — a second failure is real.
      if (error instanceof QueryFailedError && this.isUniqueViolation(error)) {
        this.logger.warn(
          `Concurrent payment initiation for order ${orderId}; retrying on the existing row`,
        );
        await queryRunner.release();
        return this.claimPaymentForAttempt(orderId, transactionId, order);
      }

      throw error;
    } finally {
      if (!queryRunner.isReleased) {
        await queryRunner.release();
      }
    }
  }

  /** Postgres unique_violation. */
  private isUniqueViolation(error: QueryFailedError): boolean {
    return (error as QueryFailedError & { code?: string }).code === '23505';
  }

  /**
   * Handle the payment success callback (success_url and IPN).
   *
   * The route is @Public() because SSLCommerz calls it server to server
   * with no bearer token, so EVERY field of `body` is attacker
   * controllable. Nothing here trusts it. The body supplies two lookup
   * keys and nothing else:
   *
   *   tran_id -> which payment row the caller claims to be talking about
   *   val_id  -> the handle we use to ask the gateway what really happened
   *
   * The gateway's own answer, fetched by us over TLS with our store
   * credentials, is the only input that can move a payment to SUCCESS.
   * Amount, currency, transaction id and order mapping are all checked
   * against it. A mismatch, a missing field, a failed query or an
   * unexpected status all leave the payment untouched.
   */
  async handleSuccess(body: SslCommerzCallbackBody) {
    const tranId = typeof body?.tran_id === 'string' ? body.tran_id : '';
    const valId = typeof body?.val_id === 'string' ? body.val_id : '';

    // Both ids are concatenated into a gateway URL by sslcommerz-lts
    // without encoding, so reject anything that is not a plain token
    // before going further.
    if (!SAFE_GATEWAY_TOKEN.test(tranId)) {
      this.logger.warn(`Rejected success callback: malformed tran_id (${tranId.slice(0, 40)})`);
      throw new BadRequestException('Invalid transaction reference');
    }

    if (!SAFE_GATEWAY_TOKEN.test(valId)) {
      this.logger.warn(`Rejected success callback for ${tranId}: missing or malformed val_id`);
      throw new BadRequestException('Invalid validation reference');
    }

    // 1. Read the claimed payment. No lock, no writes.
    const claimed = await this.paymentRepo.findOne({
      where: { transaction_id: tranId },
      relations: ['order'],
    });

    if (!claimed) {
      // Also the path taken by a late callback for a superseded
      // attempt: a retry overwrote transaction_id, so the old one no
      // longer resolves and cannot complete anything.
      this.logger.warn(`Success callback for unknown transaction: ${tranId}`);
      throw new NotFoundException('Payment not found');
    }

    if (claimed.status === PaymentStatus.SUCCESS) {
      // Replay of an already-settled payment. Idempotent: no gateway
      // call, no write.
      return { message: 'Payment already processed' };
    }

    if (claimed.status === PaymentStatus.REFUNDED) {
      this.logger.warn(`Success callback for refunded payment ${tranId}; ignored`);
      throw new BadRequestException('Payment has been refunded');
    }

    // 2. Ask the gateway what actually happened. Outside any
    // transaction: this is network I/O and must not hold a row lock.
    const validation = await this.validateWithGateway(valId, tranId);

    // 3. Check the gateway's answer against our own record.
    const mismatch = this.findValidationMismatch(validation, claimed);
    if (mismatch) {
      this.logger.error(
        `REJECTED payment ${tranId}: ${mismatch}. Gateway status=${validation.status}, ` +
          `amount=${validation.amount} ${validation.currency}; ` +
          `expected ${claimed.amount} ${claimed.currency}`,
      );
      await this.recordFailedValidation(claimed.id, validation);
      throw new BadRequestException('Payment validation failed');
    }

    // 4. Commit, under a row lock.
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const payment = await queryRunner.manager.findOne(Payment, {
        where: { id: claimed.id },
        relations: ['order'],
        lock: { mode: 'pessimistic_write' },
      });

      if (!payment) {
        throw new NotFoundException('Payment not found');
      }

      // Re-check under the lock. A concurrent callback may have settled
      // this payment while we were talking to the gateway, and a
      // concurrent retry may have re-pointed the row at a newer
      // attempt, in which case this validated result is stale.
      if (payment.status === PaymentStatus.SUCCESS) {
        await queryRunner.rollbackTransaction();
        return { message: 'Payment already processed' };
      }

      if (payment.transaction_id !== tranId) {
        await queryRunner.rollbackTransaction();
        this.logger.warn(
          `Discarded validated result for ${tranId}: row now holds ${payment.transaction_id}`,
        );
        throw new BadRequestException('Payment attempt superseded');
      }

      payment.status = PaymentStatus.SUCCESS;
      payment.paid_at = new Date();
      // Store the gateway's validated answer, not the callback body.
      payment.gateway_response = validation;
      await queryRunner.manager.save(Payment, payment);

      const order = payment.order;
      order.status = OrderStatus.CONFIRMED;
      await queryRunner.manager.save(Order, order);

      await queryRunner.commitTransaction();

      this.eventEmitter.emit('payment.success', {
        orderId: order.id,
        orderNumber: order.order_number,
        transactionId: tranId,
        // The validated amount, never the one the caller sent.
        amount: Number(validation.amount),
      });

      this.logger.log(`Payment validated and settled: ${tranId} for order ${order.order_number}`);

      return { message: 'Payment processed successfully' };
    } catch (error) {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      this.logger.error(`Payment success handling failed: ${error.message}`, error.stack);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Query the SSLCommerz validation API for one val_id.
   *
   * Any transport failure is fatal to the callback: without the
   * gateway's confirmation we must not settle, so we fail closed.
   */
  private async validateWithGateway(
    valId: string,
    tranId: string,
  ): Promise<SslCommerzValidationResponse> {
    try {
      const sslcz = this.createGatewayClient();
      const response = (await sslcz.validate({ val_id: valId })) as
        | SslCommerzValidationResponse
        | undefined;

      if (!response || typeof response !== 'object') {
        throw new Error('empty validation response');
      }

      return response;
    } catch (error) {
      this.logger.error(
        `Gateway validation call failed for ${tranId}: ${error.message}`,
        error.stack,
      );
      throw new BadRequestException('Payment validation failed');
    }
  }

  /**
   * Compare the gateway's validated transaction with our payment row.
   * Returns a reason string on mismatch, or null when everything lines
   * up. Fail-closed: an absent field is a mismatch, not a pass.
   */
  private findValidationMismatch(
    validation: SslCommerzValidationResponse,
    payment: Payment,
  ): string | null {
    const status = typeof validation.status === 'string' ? validation.status.toUpperCase() : '';
    if (!(SSLCOMMERZ_VALID_STATUSES as readonly string[]).includes(status)) {
      return `gateway status is "${validation.status ?? 'missing'}", not VALID/VALIDATED`;
    }

    if (validation.tran_id !== payment.transaction_id) {
      return `tran_id mismatch (gateway "${validation.tran_id ?? 'missing'}")`;
    }

    if (!this.amountsMatch(validation.amount, payment.amount)) {
      return `amount mismatch (gateway "${validation.amount ?? 'missing'}")`;
    }

    const currency =
      typeof validation.currency === 'string' ? validation.currency.toUpperCase() : '';
    if (currency !== String(payment.currency).toUpperCase()) {
      return `currency mismatch (gateway "${validation.currency ?? 'missing'}")`;
    }

    if (!payment.order?.id) {
      return 'payment is not linked to an order';
    }

    return null;
  }

  /**
   * Persist a rejected validation for investigation, without touching
   * the payment's status. Best effort: a logging failure must not mask
   * the rejection itself.
   */
  private async recordFailedValidation(
    paymentId: number,
    validation: SslCommerzValidationResponse,
  ): Promise<void> {
    try {
      const row = await this.paymentRepo.findOne({ where: { id: paymentId } });
      if (!row) {
        return;
      }
      row.gateway_response = {
        rejected_validation: validation,
        rejected_at: new Date().toISOString(),
      };
      await this.paymentRepo.save(row);
    } catch (error) {
      this.logger.error(
        `Could not record failed validation for payment ${paymentId}: ${error.message}`,
      );
    }
  }

  /**
   * Pull a well-formed transaction id out of an untrusted callback
   * body, or null.
   *
   * Returning null rather than throwing keeps these callbacks quiet for
   * the gateway, which retries on a non-2xx: a malformed body is not
   * something a retry can fix, and these two routes only ever move a
   * payment in the harmless direction.
   */
  private readCallbackTransactionId(
    body: SslCommerzCallbackBody,
    kind: string,
  ): string | null {
    const tranId = typeof body?.tran_id === 'string' ? body.tran_id : '';

    if (!SAFE_GATEWAY_TOKEN.test(tranId)) {
      this.logger.warn(`Ignored ${kind} callback: malformed tran_id (${tranId.slice(0, 40)})`);
      return null;
    }

    return tranId;
  }

  /**
   * Handle payment failure
   */
  async handleFailure(body: SslCommerzCallbackBody) {
    const tranId = this.readCallbackTransactionId(body, 'failure');
    if (!tranId) {
      return { message: 'Payment failure recorded' };
    }

    const payment = await this.paymentRepo.findOne({
      where: { transaction_id: tranId },
    });

    // Only a pending attempt may be marked failed. A settled payment is
    // never downgraded on the word of a callback, and marking an
    // attempt failed does not block it: handleSuccess still accepts a
    // FAILED row, because the gateway's validation is authoritative.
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
  async handleCancel(body: SslCommerzCallbackBody) {
    const tranId = this.readCallbackTransactionId(body, 'cancellation');
    if (!tranId) {
      return { message: 'Payment cancellation recorded' };
    }

    const payment = await this.paymentRepo.findOne({
      where: { transaction_id: tranId },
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
  /**
   * Payment record for an order, on behalf of an authenticated requester.
   *
   * Exposes transaction ids and amounts, so it is readable only by the
   * order's owner and by staff. Everyone else gets a 404, matching the
   * order and invoice reads so that order ids cannot be probed.
   *
   * Staff get the full row; the owner gets toCustomerPayment() (T0,
   * ACR-010): no raw gateway response, gateway URL or nested order/user.
   */
  async getByOrderId(orderId: number, requester: JwtPayload): Promise<Payment | CustomerPaymentView> {
    const payment = await this.paymentRepo.findOne({
      where: { order: { id: orderId } },
      relations: ['order', 'order.user'],
    });

    if (!payment) {
      throw new NotFoundException('Payment not found for this order');
    }

    if (
      !canAccessOwnedResource({
        requesterId: requester?.sub,
        requesterRole: requester?.role,
        ownerId: payment.order?.user?.id,
      })
    ) {
      this.logger.warn(
        `Blocked payment read: user ${requester?.sub} (${requester?.role}) requested payment for order ${orderId}`,
      );
      throw new NotFoundException('Payment not found for this order');
    }

    return isStaffRole(requester?.role) ? payment : toCustomerPayment(payment);
  }
}
