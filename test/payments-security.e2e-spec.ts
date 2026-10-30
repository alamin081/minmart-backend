/**
 * ============================================================
 * Payment security — gateway validation and retry safety
 * ============================================================
 *
 * Real PaymentsController + real PaymentsService + the real global
 * ValidationPipe. The SSLCommerz client is the only thing stubbed, so
 * every decision under test (what validates, what settles, what is
 * refused) is the production code path. No database is touched: the
 * Payment/Order repositories and the DataSource query runner are
 * doubles that emulate the UNIQUE constraint on payments.order_id.
 *
 * Issue A — server-side validation:
 *   valid success · invalid val_id · amount mismatch · currency
 *   mismatch · wrong tran_id · wrong order mapping · duplicate
 *   callback · replay · gateway unreachable · malformed input
 *
 * Issue B — retry:
 *   retry from PENDING · from FAILED · after SUCCESS · after REFUNDED ·
 *   concurrent retry · old-transaction callback after retry ·
 *   unique-constraint behaviour
 */

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import * as request from 'supertest';

import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { Payment } from '../src/payments/entities/payment.entity';
import { Order } from '../src/orders/entities/order.entity';
import { PaymentStatus } from '../src/common/enums/payment-status.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { Role } from '../src/common/enums/role.enum';
import { JwtPayload } from '../src/common/interfaces/jwt-payload.interface';
import { SslCommerzValidationResponse } from '../src/payments/interfaces/sslcommerz-validation.interface';

// ─── Gateway stub ────────────────────────────────────────────
//
// sslcommerz-lts is replaced wholesale so no HTTP leaves the test and
// the service's own `new SSLCommerzPayment(...)` picks up the stub.

const gateway = {
  init: jest.fn(),
  validate: jest.fn(),
};

jest.mock('sslcommerz-lts', () =>
  jest.fn().mockImplementation(() => ({
    init: (...args: unknown[]) => gateway.init(...args),
    validate: (...args: unknown[]) => gateway.validate(...args),
  })),
);

// ─── Fixtures ────────────────────────────────────────────────

const CUSTOMER: JwtPayload = { sub: 1, phone: '01700000001', role: Role.USER };
const ORDER_ID = 500;
const TRAN_A = 'TXN-1700000000000-AAAAAA';
const TRAN_B = 'TXN-1700000000001-BBBBBB';

let currentUser: JwtPayload;

interface Row {
  id: number;
  transaction_id: string | null;
  amount: number;
  currency: string;
  status: PaymentStatus;
  payment_method: string | null;
  gateway_url: string | null;
  gateway_response: unknown;
  paid_at: Date | null;
  order: Partial<Order>;
}

/** The single payments row, or null. Emulates the UNIQUE order_id. */
let paymentRow: Row | null = null;
let orderRow: Partial<Order>;
/** Every status the row passed through, for assertions. */
let statusTrail: PaymentStatus[] = [];

/**
 * Read the row without letting control-flow analysis narrow it: the
 * service mutates `paymentRow` through the doubles, which TypeScript
 * cannot see, so a literal `paymentRow = null` would narrow later
 * reads to `never`.
 */
function row(): Row | null {
  return paymentRow;
}

function makeOrder(status: OrderStatus = OrderStatus.PENDING): Partial<Order> {
  return {
    id: ORDER_ID,
    order_number: 'ORD-500',
    status,
    final_amount: 1500,
    payment_method: 'SSLCOMMERZ',
    shipping_address: 'addr',
    shipping_phone: '01700000001',
    shipping_email: 'c@example.com',
    user: { id: CUSTOMER.sub, full_name: 'C' } as Order['user'],
  };
}

function makePayment(status: PaymentStatus, tranId: string | null = TRAN_A): Row {
  return {
    id: 77,
    transaction_id: tranId,
    amount: 1500,
    currency: 'BDT',
    status,
    payment_method: 'SSLCOMMERZ',
    gateway_url: 'https://sandbox.sslcommerz.com/old-session',
    gateway_response: { old: true },
    paid_at: null,
    order: orderRow,
  };
}

/** A gateway answer that should settle the payment. */
function validResponse(over: Partial<SslCommerzValidationResponse> = {}) {
  return {
    status: 'VALID',
    tran_id: TRAN_A,
    amount: '1500.00',
    currency: 'BDT',
    val_id: 'VAL123',
    bank_tran_id: 'BANK1',
    ...over,
  };
}

// ─── Repository / DataSource doubles ─────────────────────────

function matchesWhere(row: Row, where: Record<string, unknown>): boolean {
  if ('transaction_id' in where) return row.transaction_id === where.transaction_id;
  if ('id' in where) return row.id === where.id;
  if ('order' in where) {
    const o = where.order as { id?: number } | undefined;
    return row.order?.id === o?.id;
  }
  return false;
}

const paymentRepo = {
  findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
    paymentRow && matchesWhere(paymentRow, where) ? { ...paymentRow } : null,
  ),
  save: jest.fn(async (row: Row) => {
    paymentRow = { ...(paymentRow as Row), ...row };
    return paymentRow;
  }),
  create: jest.fn((dto: Partial<Row>) => ({ ...dto })),
};

const orderRepo = {
  findOne: jest.fn(async () => (orderRow ? { ...orderRow } : null)),
  save: jest.fn(async (row: Partial<Order>) => {
    orderRow = { ...orderRow, ...row };
    return orderRow;
  }),
};

/** Query runner that writes straight through to the fixtures. */
function makeQueryRunner() {
  return {
    isReleased: false,
    isTransactionActive: false,
    connect: jest.fn(async function (this: { isReleased: boolean }) {}),
    startTransaction: jest.fn(async function (this: { isTransactionActive: boolean }) {
      this.isTransactionActive = true;
    }),
    commitTransaction: jest.fn(async function (this: { isTransactionActive: boolean }) {
      this.isTransactionActive = false;
    }),
    rollbackTransaction: jest.fn(async function (this: { isTransactionActive: boolean }) {
      this.isTransactionActive = false;
    }),
    release: jest.fn(async function (this: { isReleased: boolean }) {
      this.isReleased = true;
    }),
    manager: {
      findOne: jest.fn(async (entity: unknown, opts: { where: Record<string, unknown> }) => {
        if (entity === Payment) {
          return paymentRow && matchesWhere(paymentRow, opts.where) ? { ...paymentRow } : null;
        }
        return orderRow ? { ...orderRow } : null;
      }),
      create: jest.fn((_entity: unknown, dto: Partial<Row>) => ({ ...dto })),
      save: jest.fn(async (entity: unknown, row: Row | Partial<Order>) => {
        if (entity === Payment) {
          const next = { ...(paymentRow ?? {}), ...(row as Row) } as Row;
          next.id = next.id ?? 77;
          paymentRow = next;
          statusTrail.push(next.status);
          return next;
        }
        orderRow = { ...orderRow, ...(row as Partial<Order>) };
        return orderRow;
      }),
    },
  };
}

describe('Payment security (validation + retry)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const dataSource = { createQueryRunner: jest.fn(() => makeQueryRunner()) };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [
        PaymentsService,
        { provide: getRepositoryToken(Payment), useValue: paymentRepo },
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) =>
              ({
                SSLCOMMERZ_STORE_ID: 'store',
                SSLCOMMERZ_STORE_PASSWORD: 'pass',
                SSLCOMMERZ_IS_LIVE: 'false',
                SSLCOMMERZ_SUCCESS_URL: 'http://localhost/success',
                SSLCOMMERZ_FAIL_URL: 'http://localhost/fail',
                SSLCOMMERZ_CANCEL_URL: 'http://localhost/cancel',
                SSLCOMMERZ_IPN_URL: 'http://localhost/ipn',
              })[k],
          },
        },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: { user?: JwtPayload }, _res: unknown, next: () => void) => {
      req.user = currentUser;
      next();
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    currentUser = CUSTOMER;
    orderRow = makeOrder();
    paymentRow = null;
    statusTrail = [];
    gateway.init.mockResolvedValue({ GatewayPageURL: 'https://sandbox.sslcommerz.com/new' });
    gateway.validate.mockResolvedValue(validResponse());
  });

  const success = (body: Record<string, unknown>) =>
    request(app.getHttpServer()).post('/payments/success').send(body);

  // ══════════════════════════════════════════════════════════
  // Issue A — server-side validation
  // ══════════════════════════════════════════════════════════

  describe('valid SSLCommerz success', () => {
    beforeEach(() => {
      paymentRow = makePayment(PaymentStatus.PENDING);
    });

    it('settles the payment and confirms the order', async () => {
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(201);

      expect(paymentRow?.status).toBe(PaymentStatus.SUCCESS);
      expect(paymentRow?.paid_at).toBeInstanceOf(Date);
      expect(orderRow.status).toBe(OrderStatus.CONFIRMED);
    });

    it('queries the gateway with the callback val_id', async () => {
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(201);

      expect(gateway.validate).toHaveBeenCalledTimes(1);
      expect(gateway.validate).toHaveBeenCalledWith({ val_id: 'VAL123' });
    });

    it('stores the gateway answer, not the callback body', async () => {
      await success({ tran_id: TRAN_A, val_id: 'VAL123', amount: '1', injected: 'x' }).expect(201);

      expect(paymentRow?.gateway_response).toMatchObject({ val_id: 'VAL123', status: 'VALID' });
      expect(JSON.stringify(paymentRow?.gateway_response)).not.toContain('injected');
    });

    it('accepts VALIDATED as well as VALID', async () => {
      gateway.validate.mockResolvedValue(validResponse({ status: 'VALIDATED' }));
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(201);
      expect(paymentRow?.status).toBe(PaymentStatus.SUCCESS);
    });
  });

  describe('rejected transactions never reach SUCCESS', () => {
    beforeEach(() => {
      paymentRow = makePayment(PaymentStatus.PENDING);
    });

    it('invalid val_id — gateway says INVALID_TRANSACTION', async () => {
      gateway.validate.mockResolvedValue({ status: 'INVALID_TRANSACTION' });
      await success({ tran_id: TRAN_A, val_id: 'BOGUS' }).expect(400);

      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
      expect(orderRow.status).toBe(OrderStatus.PENDING);
    });

    it('gateway reports FAILED', async () => {
      gateway.validate.mockResolvedValue(validResponse({ status: 'FAILED' }));
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('amount mismatch — underpayment', async () => {
      gateway.validate.mockResolvedValue(validResponse({ amount: '1.00' }));
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);

      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
      expect(orderRow.status).toBe(OrderStatus.PENDING);
    });

    it('currency mismatch', async () => {
      gateway.validate.mockResolvedValue(validResponse({ currency: 'USD' }));
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('wrong tran_id — gateway answer is for a different transaction', async () => {
      gateway.validate.mockResolvedValue(validResponse({ tran_id: 'TXN-SOMEONE-ELSE' }));
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('wrong order mapping — payment has no order', async () => {
      paymentRow = { ...makePayment(PaymentStatus.PENDING), order: {} };
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('missing amount in the gateway answer', async () => {
      gateway.validate.mockResolvedValue({ status: 'VALID', tran_id: TRAN_A, currency: 'BDT' });
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('gateway unreachable — fails closed', async () => {
      gateway.validate.mockRejectedValue(new Error('ETIMEDOUT'));
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);

      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
      expect(orderRow.status).toBe(OrderStatus.PENDING);
    });

    it('empty gateway response — fails closed', async () => {
      gateway.validate.mockResolvedValue(undefined);
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('records the rejection without changing status', async () => {
      gateway.validate.mockResolvedValue(validResponse({ amount: '1.00' }));
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);

      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
      expect(paymentRow?.gateway_response).toMatchObject({
        rejected_validation: expect.objectContaining({ amount: '1.00' }),
      });
    });
  });

  describe('untrusted callback input', () => {
    beforeEach(() => {
      paymentRow = makePayment(PaymentStatus.PENDING);
    });

    it('a callback with no val_id cannot settle anything', async () => {
      await success({ tran_id: TRAN_A }).expect(400);

      expect(gateway.validate).not.toHaveBeenCalled();
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it.each([
      'TXN-A&store_id=evil',
      'TXN-A#truncate',
      "TXN-A' OR '1'='1",
      'TXN-A/../../x',
      'TXN A',
    ])('rejects a malformed tran_id: %s', async (tranId) => {
      await success({ tran_id: tranId, val_id: 'VAL123' }).expect(400);
      expect(gateway.validate).not.toHaveBeenCalled();
    });

    it.each(['VAL&store_id=evil', 'VAL#x', 'VAL 123'])(
      'rejects a malformed val_id: %s',
      async (valId) => {
        await success({ tran_id: TRAN_A, val_id: valId }).expect(400);
        expect(gateway.validate).not.toHaveBeenCalled();
      },
    );

    it('a callback for an unknown transaction is a 404', async () => {
      await success({ tran_id: 'TXN-UNKNOWN-999999', val_id: 'VAL123' }).expect(404);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });
  });

  describe('duplicate and replayed callbacks', () => {
    it('a duplicate callback is idempotent and re-validates nothing', async () => {
      paymentRow = makePayment(PaymentStatus.PENDING);

      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(201);
      expect(paymentRow?.status).toBe(PaymentStatus.SUCCESS);
      const paidAt = paymentRow?.paid_at;

      gateway.validate.mockClear();
      const second = await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(201);

      expect(second.body.message ?? second.body.data?.message).toBeDefined();
      expect(gateway.validate).not.toHaveBeenCalled();
      expect(paymentRow?.paid_at).toBe(paidAt);
      expect(statusTrail.filter((s) => s === PaymentStatus.SUCCESS)).toHaveLength(1);
    });

    it('a replay long after settlement changes nothing', async () => {
      paymentRow = makePayment(PaymentStatus.SUCCESS);
      paymentRow.paid_at = new Date('2026-01-01T00:00:00Z');
      orderRow.status = OrderStatus.DELIVERED;

      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(201);

      expect(paymentRow?.paid_at).toEqual(new Date('2026-01-01T00:00:00Z'));
      expect(orderRow.status).toBe(OrderStatus.DELIVERED);
      expect(gateway.validate).not.toHaveBeenCalled();
    });

    it('a refunded payment cannot be re-settled', async () => {
      paymentRow = makePayment(PaymentStatus.REFUNDED);
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.REFUNDED);
    });
  });

  // ══════════════════════════════════════════════════════════
  // Issue B — retry
  // ══════════════════════════════════════════════════════════

  const initiate = () =>
    request(app.getHttpServer()).post(`/payments/initiate/${ORDER_ID}`).send();

  describe('retry', () => {
    it('from PENDING reuses the row with a new transaction id', async () => {
      paymentRow = makePayment(PaymentStatus.PENDING, TRAN_A);

      await initiate().expect(201);

      expect(paymentRow?.id).toBe(77);
      expect(paymentRow?.transaction_id).not.toBe(TRAN_A);
      expect(paymentRow?.transaction_id).toMatch(/^TXN-\d+-[A-Z0-9]{6}$/);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('from FAILED reuses the row instead of inserting a duplicate', async () => {
      paymentRow = makePayment(PaymentStatus.FAILED, TRAN_A);

      await initiate().expect(201);

      expect(paymentRow?.id).toBe(77);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
      expect(paymentRow?.transaction_id).not.toBe(TRAN_A);
      // The old attempt's artefacts are gone.
      expect(paymentRow?.paid_at).toBeNull();
    });

    it('from CANCELLED reuses the row', async () => {
      paymentRow = makePayment(PaymentStatus.CANCELLED, TRAN_A);
      await initiate().expect(201);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('after SUCCESS is refused', async () => {
      paymentRow = makePayment(PaymentStatus.SUCCESS, TRAN_A);

      await initiate().expect(400);

      expect(paymentRow?.status).toBe(PaymentStatus.SUCCESS);
      expect(paymentRow?.transaction_id).toBe(TRAN_A);
      expect(gateway.init).not.toHaveBeenCalled();
    });

    it('after REFUNDED is refused', async () => {
      paymentRow = makePayment(PaymentStatus.REFUNDED, TRAN_A);
      await initiate().expect(400);
      expect(paymentRow?.status).toBe(PaymentStatus.REFUNDED);
    });

    it('creates the row on a first attempt', async () => {
      paymentRow = null;
      await initiate().expect(201);
      expect(row()?.status).toBe(PaymentStatus.PENDING);
      expect(row()?.transaction_id).toMatch(/^TXN-/);
    });

    it('never produces a second payments row', async () => {
      paymentRow = makePayment(PaymentStatus.FAILED, TRAN_A);

      await initiate().expect(201);
      await initiate().expect(201);
      await initiate().expect(201);

      // The double emulates the UNIQUE order_id: a single row, reused.
      expect(paymentRow?.id).toBe(77);
    });

    it('concurrent retries leave exactly one live transaction id', async () => {
      paymentRow = makePayment(PaymentStatus.FAILED, TRAN_A);

      await Promise.all([initiate(), initiate(), initiate()]);

      expect(paymentRow?.id).toBe(77);
      expect(paymentRow?.transaction_id).toMatch(/^TXN-/);
      expect(paymentRow?.transaction_id).not.toBe(TRAN_A);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });
  });

  describe('old transaction callback after a retry', () => {
    it('cannot settle the order', async () => {
      // Attempt A failed; attempt B is now live on the same row.
      paymentRow = makePayment(PaymentStatus.PENDING, TRAN_B);

      // A delayed success callback quoting the superseded attempt A.
      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(404);

      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
      expect(paymentRow?.transaction_id).toBe(TRAN_B);
      expect(orderRow.status).toBe(OrderStatus.PENDING);
      expect(gateway.validate).not.toHaveBeenCalled();
    });

    it('the live attempt still settles normally', async () => {
      paymentRow = makePayment(PaymentStatus.PENDING, TRAN_B);
      gateway.validate.mockResolvedValue(validResponse({ tran_id: TRAN_B }));

      await success({ tran_id: TRAN_B, val_id: 'VAL123' }).expect(201);

      expect(paymentRow?.status).toBe(PaymentStatus.SUCCESS);
      expect(orderRow.status).toBe(OrderStatus.CONFIRMED);
    });
  });

  describe('fail and cancel callbacks', () => {
    it('mark a pending attempt failed', async () => {
      paymentRow = makePayment(PaymentStatus.PENDING);
      await request(app.getHttpServer())
        .post('/payments/fail')
        .send({ tran_id: TRAN_A })
        .expect(201);
      expect(paymentRow?.status).toBe(PaymentStatus.FAILED);
    });

    it('never downgrade a settled payment', async () => {
      paymentRow = makePayment(PaymentStatus.SUCCESS);
      await request(app.getHttpServer())
        .post('/payments/fail')
        .send({ tran_id: TRAN_A })
        .expect(201);
      expect(paymentRow?.status).toBe(PaymentStatus.SUCCESS);
    });

    it('ignore a malformed tran_id without touching anything', async () => {
      paymentRow = makePayment(PaymentStatus.PENDING);
      await request(app.getHttpServer())
        .post('/payments/cancel')
        .send({ tran_id: 'bad id&x=1' })
        .expect(201);
      expect(paymentRow?.status).toBe(PaymentStatus.PENDING);
    });

    it('a FAILED attempt can still be settled by a validated callback', async () => {
      // Guards against a denial of service: anyone can POST to the
      // public fail callback, so being marked FAILED must not block a
      // genuine, gateway-validated success.
      paymentRow = makePayment(PaymentStatus.FAILED);

      await success({ tran_id: TRAN_A, val_id: 'VAL123' }).expect(201);

      expect(paymentRow?.status).toBe(PaymentStatus.SUCCESS);
      expect(orderRow.status).toBe(OrderStatus.CONFIRMED);
    });
  });
});
