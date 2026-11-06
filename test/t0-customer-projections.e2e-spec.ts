/**
 * ============================================================
 * T0 E9 / ACR-010 — what a customer sees of other people
 * ============================================================
 *
 * Real OrdersController/OrdersService, PaymentsController/PaymentsService
 * and DeliveryController, real JwtAuthGuard (global), RolesGuard and the
 * main.ts pipe and interceptors. Repositories, DeliveryService and
 * DeliveryAccessService are doubles. No database is touched.
 *
 * Covers:
 *   (a) GET /orders/:id — the owner sees status_history.changed_by as
 *       { role } only, the payment without gateway data and no cost_price;
 *       staff see the full order
 *   (b) GET /payments/order/:orderId — the owner gets status, transaction
 *       reference, method, amount and times only; staff the full row
 *   (c) GET /deliveries/order/:orderId — the owner sees the rider's name
 *       only; staff and the assigned rider the full row
 *   (d) none of these responses carries a staff/rider email, phone or
 *       password hash, at any depth
 */

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as request from 'supertest';

import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { InvoiceService } from '../src/orders/invoice.service';
import { Order } from '../src/orders/entities/order.entity';
import { OrderItem } from '../src/orders/entities/order-item.entity';
import { OrderStatusHistory } from '../src/orders/entities/order-status-history.entity';
import { Product } from '../src/products/entities/product.entity';
import { ProductVariant } from '../src/products/entities/product-variant.entity';
import { ProductImage } from '../src/product-images/entities/product-image.entity';
import { InventoryService } from '../src/inventory/inventory.service';
import { CouponsService } from '../src/coupons/coupons.service';
import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { Payment } from '../src/payments/entities/payment.entity';
import { DeliveryController } from '../src/delivery/delivery.controller';
import { DeliveryService } from '../src/delivery/delivery.service';
import { DeliveryAccessService } from '../src/delivery/delivery-access.service';
import { Role } from '../src/common/enums/role.enum';
import { OrderStatus } from '../src/common/enums/order-status.enum';
import { DeliveryStatus } from '../src/common/enums/delivery-status.enum';
import { applyMainPipeline, authProviders, bearer, collectKeys } from './t0-harness';

const OWNER_ID = 1;
const RIDER_ID = 44;
const ORDER_ID = 100;

const CUSTOMER = bearer(Role.USER, OWNER_ID);
const OTHER_CUSTOMER = bearer(Role.USER, 2);
const MANAGER = bearer(Role.MANAGER, 3);
const RIDER = bearer(Role.DELIVERY_AGENT, RIDER_ID);

/** Personal data of people other than the customer. */
const STAFF_USER = { id: 77, full_name: 'Karim Staff', email: 'karim.staff@minmart.test', phone: '01811111111', role: Role.MANAGER, status: 'ACTIVE', address: 'Staff Quarter 3' };
const RIDER_USER = { id: RIDER_ID, full_name: 'Rafiq Rider', email: 'rafiq.rider@minmart.test', phone: '01922222222', role: Role.DELIVERY_AGENT, status: 'ACTIVE', address: 'Rider Mess 9', gender: 'male' };
const FOREIGN_PII = [STAFF_USER.email, STAFF_USER.phone, STAFF_USER.address, 'Karim Staff', RIDER_USER.email, RIDER_USER.phone, RIDER_USER.address];

const GATEWAY = { val_id: 'VAL-RAW-1', card_no: '4111XXXXXXXX1111', bank_tran_id: 'BANK-9', risk_level: '0' };

function payment() {
  return {
    id: 7, transaction_id: 'TXN-1', amount: '500.00', currency: 'BDT', status: 'PAID', payment_method: 'SSLCOMMERZ',
    gateway_response: GATEWAY, gateway_url: 'https://sandbox.sslcommerz.com/gw/abc',
    paid_at: new Date('2026-01-01T01:00:00Z'), created_at: new Date('2026-01-01T00:30:00Z'),
  };
}

function order() {
  return {
    id: ORDER_ID, order_number: 'ORD-100', status: OrderStatus.CONFIRMED,
    user: { id: OWNER_ID, full_name: 'Owner Customer', phone: '01700000001', email: 'owner@example.com' },
    total_amount: 500, discount_amount: 0, delivery_charge: 0, final_amount: 500,
    shipping_address: '12 Road 3, Dhaka', shipping_phone: '01700000001', payment_method: 'SSLCOMMERZ',
    items: [{ id: 1, quantity: 2, unit_price: 250, total_price: 500, variant: { id: 55, price: '250.00', cost_price: '180.00' }, product: { id: 9, name: 'Rice' } }],
    payment: { ...payment(), order: undefined },
    status_history: [
      { id: 1, from_status: null, to_status: OrderStatus.PENDING, note: null, changed_by: { id: OWNER_ID, full_name: 'Owner Customer', role: Role.USER }, created_at: new Date('2026-01-01T00:00:00Z') },
      { id: 2, from_status: OrderStatus.PENDING, to_status: OrderStatus.CONFIRMED, note: 'Confirmed by phone', changed_by: STAFF_USER, created_at: new Date('2026-01-01T00:10:00Z') },
      { id: 3, from_status: OrderStatus.CONFIRMED, to_status: OrderStatus.CONFIRMED, note: null, changed_by: null, created_at: new Date('2026-01-01T00:20:00Z') },
    ],
    created_at: new Date('2026-01-01T00:00:00Z'),
  };
}

function delivery() {
  return {
    id: 12, status: DeliveryStatus.PICKED_UP, notes: 'Gate code 4471, call before',
    assigned_at: new Date('2026-01-01T02:00:00Z'), accepted_at: new Date('2026-01-01T02:05:00Z'),
    picked_up_at: new Date('2026-01-01T02:30:00Z'), delivered_at: null,
    created_at: new Date('2026-01-01T02:00:00Z'), updated_at: new Date('2026-01-01T02:30:00Z'),
    order: { id: ORDER_ID, order_number: 'ORD-100', status: OrderStatus.CONFIRMED },
    agent: RIDER_USER,
  };
}

describe('T0 E9 / ACR-010 — customer projections', () => {
  let app: INestApplication;
  const orderRepo = { findOne: jest.fn() };
  const paymentRepo = { findOne: jest.fn() };
  const deliveryService = { getByOrderId: jest.fn() };
  const deliveryAccess = { forOrder: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController, PaymentsController, DeliveryController],
      providers: [
        OrdersService,
        InvoiceService,
        PaymentsService,
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        { provide: getRepositoryToken(OrderItem), useValue: {} },
        { provide: getRepositoryToken(OrderStatusHistory), useValue: {} },
        { provide: getRepositoryToken(Product), useValue: {} },
        { provide: getRepositoryToken(ProductVariant), useValue: {} },
        { provide: getRepositoryToken(ProductImage), useValue: {} },
        { provide: getRepositoryToken(Payment), useValue: paymentRepo },
        { provide: InventoryService, useValue: {} },
        { provide: CouponsService, useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: getDataSourceToken(), useValue: {} },
        { provide: DeliveryService, useValue: deliveryService },
        { provide: DeliveryAccessService, useValue: deliveryAccess },
        ...authProviders(),
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    applyMainPipeline(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    orderRepo.findOne.mockResolvedValue(order());
    paymentRepo.findOne.mockResolvedValue({ ...payment(), order: order() });
    deliveryService.getByOrderId.mockResolvedValue(delivery());
    deliveryAccess.forOrder.mockResolvedValue({
      deliveryId: 12, orderId: ORDER_ID, ownerId: OWNER_ID, agentId: RIDER_ID,
      deliveryStatus: DeliveryStatus.PICKED_UP, orderStatus: OrderStatus.CONFIRMED,
    });
  });

  const get = (path: string, auth: string) => request(app.getHttpServer()).get(path).set('Authorization', auth);

  function expectNoForeignPii(body: unknown) {
    const text = JSON.stringify(body);
    for (const v of FOREIGN_PII) expect(text).not.toContain(v);
    const keys = collectKeys(body);
    for (const k of ['password', 'refresh_token', 'password_reset_token', 'gateway_response', 'gateway_url', 'cost_price']) {
      expect(keys.has(k)).toBe(false);
    }
  }

  // ─── (a) E9 ───────────────────────────────────────────────

  describe('GET /orders/:id', () => {
    it('owner: changed_by is { role } only, payment without gateway data, no cost_price', async () => {
      const res = await get(`/orders/${ORDER_ID}`, CUSTOMER).expect(200);
      const data = res.body.data;
      expect(data.status_history.map((h: { changed_by: unknown }) => h.changed_by)).toEqual([
        { role: Role.USER },
        { role: Role.MANAGER },
        null,
      ]);
      expect(data.status_history[1].note).toBe('Confirmed by phone');
      expect(data.payment).toEqual({
        status: 'PAID', transaction_id: 'TXN-1', payment_method: 'SSLCOMMERZ', amount: 500, currency: 'BDT',
        paid_at: '2026-01-01T01:00:00.000Z', created_at: '2026-01-01T00:30:00.000Z',
      });
      expect(data.items[0].variant).toEqual({ id: 55, price: '250.00' });
      expectNoForeignPii(res.body);
    });

    it('another customer: still 404', async () => {
      await get(`/orders/${ORDER_ID}`, OTHER_CUSTOMER).expect(404);
    });

    it('staff: the full order, as before', async () => {
      const res = await get(`/orders/${ORDER_ID}`, MANAGER).expect(200);
      expect(res.body.data.status_history[1].changed_by).toEqual(STAFF_USER);
      expect(res.body.data.payment.gateway_response).toEqual(GATEWAY);
      expect(res.body.data.items[0].variant.cost_price).toBe('180.00');
    });
  });

  // ─── (b) ACR-010 payment ──────────────────────────────────

  describe('GET /payments/order/:orderId', () => {
    it('owner: status, reference, method, amount and times only', async () => {
      const res = await get(`/payments/order/${ORDER_ID}`, CUSTOMER).expect(200);
      expect(res.body.data).toEqual({
        status: 'PAID', transaction_id: 'TXN-1', payment_method: 'SSLCOMMERZ', amount: 500, currency: 'BDT',
        paid_at: '2026-01-01T01:00:00.000Z', created_at: '2026-01-01T00:30:00.000Z',
      });
      expectNoForeignPii(res.body);
    });

    it('staff: the full row', async () => {
      const res = await get(`/payments/order/${ORDER_ID}`, MANAGER).expect(200);
      expect(res.body.data.gateway_response).toEqual(GATEWAY);
      expect(res.body.data.order.id).toBe(ORDER_ID);
    });
  });

  // ─── (c) ACR-010 delivery ─────────────────────────────────

  describe('GET /deliveries/order/:orderId', () => {
    it("owner: the rider's name only, no internal notes", async () => {
      const res = await get(`/deliveries/order/${ORDER_ID}`, CUSTOMER).expect(200);
      const data = res.body.data;
      expect(data.agent).toEqual({ full_name: 'Rafiq Rider' });
      expect(data.status).toBe(DeliveryStatus.PICKED_UP);
      expect(data.picked_up_at).toBe('2026-01-01T02:30:00.000Z');
      expect(data.notes).toBeUndefined();
      expectNoForeignPii(res.body);
    });

    it('owner, before a rider is assigned: agent is null', async () => {
      deliveryService.getByOrderId.mockResolvedValue({ ...delivery(), agent: null });
      const res = await get(`/deliveries/order/${ORDER_ID}`, CUSTOMER).expect(200);
      expect(res.body.data.agent).toBeNull();
    });

    it('another customer: 404', async () => {
      await get(`/deliveries/order/${ORDER_ID}`, OTHER_CUSTOMER).expect(404);
    });

    it('staff: the full row', async () => {
      const res = await get(`/deliveries/order/${ORDER_ID}`, MANAGER).expect(200);
      expect(res.body.data.agent).toEqual(RIDER_USER);
      expect(res.body.data.notes).toBe('Gate code 4471, call before');
    });

    it('the assigned rider: the full row', async () => {
      const res = await get(`/deliveries/order/${ORDER_ID}`, RIDER).expect(200);
      expect(res.body.data.notes).toBe('Gate code 4471, call before');
    });
  });
});
