import { BadRequestException, ConflictException } from '@nestjs/common';
import { getMetadataArgsStorage } from 'typeorm';
import { OrdersService } from '../orders.service';
import { Order } from '../entities/order.entity';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { Role } from '../../common/enums/role.enum';

describe('OrdersService — Phase C Hardening Regression Suite', () => {
  const baseProduct = {
    id: 10,
    name: 'Miniket Rice',
    slug: 'miniket-rice',
    status: 'ACTIVE',
    images: [{ id: 1, image_url: 'https://cdn.example.com/rice.jpg', sort_order: 0 }],
  };

  function createHarness() {
    const orderRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (entity) => entity),
    };
    const orderItemRepo = {};
    const statusHistoryRepo = {
      create: jest.fn((data) => data),
      save: jest.fn(async (entity) => entity),
    };
    const productRepo = {};
    const variantRepo = {};
    const imageRepo = {};
    const inventoryService = {
      reserveVariantStock: jest.fn(async () => undefined),
      confirmVariantStock: jest.fn(async () => undefined),
      releaseVariantStock: jest.fn(async () => undefined),
    };
    const eventEmitter = { emit: jest.fn() };
    const couponsService = {
      validate: jest.fn(),
      recordUsage: jest.fn(async () => undefined),
    };

    const manager = {
      findOne: jest.fn(),
      create: jest.fn((_entity, data) => ({ ...data })),
      save: jest.fn(async (_entity, data) => ({ id: 501, ...data })),
    };
    const queryRunner = {
      connect: jest.fn(async () => undefined),
      startTransaction: jest.fn(async () => undefined),
      commitTransaction: jest.fn(async () => undefined),
      rollbackTransaction: jest.fn(async () => undefined),
      release: jest.fn(async () => undefined),
      manager,
    };
    const dataSource = {
      createQueryRunner: jest.fn(() => queryRunner),
    };

    const service = new OrdersService(
      orderRepo as never,
      orderItemRepo as never,
      statusHistoryRepo as never,
      productRepo as never,
      variantRepo as never,
      imageRepo as never,
      inventoryService as never,
      eventEmitter as never,
      couponsService as never,
      dataSource as never,
    );

    return {
      service,
      orderRepo,
      statusHistoryRepo,
      inventoryService,
      eventEmitter,
      couponsService,
      manager,
      queryRunner,
    };
  }

  describe('Bug 1 — Double-discount pricing fix', () => {
    it('does NOT subtract (compare_at_price - price) twice when creating an order', async () => {
      const h = createHarness();
      const variant = {
        id: 20,
        sku: 'RICE-5KG',
        name: '5 kg',
        price: 120,
        compare_at_price: 200, // 80 MRP savings per unit
        unit: 'kg',
        quantity: 5,
        attribute_values: [],
      };
      h.manager.findOne
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(variant);

      const saved = await h.service.create(7, {
        items: [{ product_id: 10, variant_id: 20, quantity: 2 }],
        shipping_address: 'Dhaka',
        shipping_phone: '01700000000',
        payment_method: 'COD',
      });

      // Selling price = 120 * 2 = 240. Previously buggy formula produced 240 - 160 = 80.
      expect(saved.total_amount).toBe(240);
      expect(saved.discount_amount).toBe(0);
      expect(saved.final_amount).toBe(240);
      expect(saved.items[0].discount_applied).toBe(160);
    });

    it('never produces negative final_amount when selling price is below 50% of MRP', async () => {
      const h = createHarness();
      const variant = {
        id: 21,
        sku: 'PROMO-1',
        name: 'Promo Pack',
        price: 100,
        compare_at_price: 500, // previously produced 100 - 400 = -300!
        unit: 'pcs',
        quantity: 1,
        attribute_values: [],
      };
      h.manager.findOne
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(variant);

      const saved = await h.service.create(7, {
        items: [{ product_id: 10, variant_id: 21, quantity: 1 }],
        shipping_address: 'Dhaka',
        shipping_phone: '01700000000',
        payment_method: 'COD',
      });

      expect(saved.total_amount).toBe(100);
      expect(saved.discount_amount).toBe(0);
      expect(saved.final_amount).toBe(100);
    });

    it('validates coupon against selling-price subtotal and sets discount_amount = couponDiscount', async () => {
      const h = createHarness();
      const variant = {
        id: 20,
        sku: 'RICE-5KG',
        name: '5 kg',
        price: 120,
        compare_at_price: 200,
        unit: 'kg',
        quantity: 5,
        attribute_values: [],
      };
      h.manager.findOne
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(variant);
      h.couponsService.validate.mockResolvedValue({
        valid: true,
        discount_amount: 40,
      });

      const saved = await h.service.create(7, {
        items: [{ product_id: 10, variant_id: 20, quantity: 2 }],
        shipping_address: 'Dhaka',
        shipping_phone: '01700000000',
        payment_method: 'COD',
        coupon_code: 'SAVE40',
      });

      expect(h.couponsService.validate).toHaveBeenCalledWith(7, {
        code: 'SAVE40',
        order_amount: 240,
      });
      expect(saved.total_amount).toBe(240);
      expect(saved.discount_amount).toBe(40);
      expect(saved.final_amount).toBe(200);
    });
  });

  describe('Bug 2 — Stock confirmation on delivery & release on cancellation', () => {
    it('loads items.variant and confirms variant stock on DELIVERED transition', async () => {
      const h = createHarness();
      h.orderRepo.findOne.mockResolvedValue({
        id: 101,
        order_number: 'MM-101',
        status: OrderStatus.OUT_FOR_DELIVERY,
        items: [
          { id: 1, quantity: 3, variant: { id: 20 } },
          { id: 2, quantity: 1, variant: { id: 21 } },
        ],
      });

      const updated = await h.service.updateStatus(
        101,
        { status: OrderStatus.DELIVERED, note: 'Delivered' },
        99,
      );

      expect(h.orderRepo.findOne).toHaveBeenCalledWith({
        where: { id: 101 },
        relations: ['items', 'items.variant'],
      });
      expect(updated.status).toBe(OrderStatus.DELIVERED);
      expect(h.inventoryService.confirmVariantStock).toHaveBeenCalledTimes(2);
      expect(h.inventoryService.confirmVariantStock).toHaveBeenNthCalledWith(
        1,
        { variantId: 20, quantity: 3, referenceType: 'order', referenceId: 101 },
        99,
      );
      expect(h.inventoryService.confirmVariantStock).toHaveBeenNthCalledWith(
        2,
        { variantId: 21, quantity: 1, referenceType: 'order', referenceId: 101 },
        99,
      );
    });

    it('releases variant stock when admin transitions order to CANCELLED via updateStatus()', async () => {
      const h = createHarness();
      h.orderRepo.findOne.mockResolvedValue({
        id: 102,
        order_number: 'MM-102',
        status: OrderStatus.PENDING,
        items: [{ id: 1, quantity: 2, variant: { id: 20 } }],
      });

      await h.service.updateStatus(102, { status: OrderStatus.CANCELLED }, 55);

      expect(h.inventoryService.releaseVariantStock).toHaveBeenCalledWith(
        { variantId: 20, quantity: 2, referenceType: 'order', referenceId: 102 },
        55,
      );
    });

    it('loads items.variant and releases variant stock in cancel()', async () => {
      const h = createHarness();
      h.orderRepo.findOne.mockResolvedValue({
        id: 103,
        order_number: 'MM-103',
        status: OrderStatus.PENDING,
        user: { id: 7 },
      });
      h.manager.findOne.mockResolvedValue({
        id: 103,
        order_number: 'MM-103',
        status: OrderStatus.PENDING,
        user: { id: 7 },
        items: [{ id: 1, quantity: 4, variant: { id: 20 } }],
      });

      await h.service.cancel(
        103,
        { sub: 7, role: Role.USER, phone: '01700000000' } as never,
        'Changed my mind',
      );

      expect(h.manager.findOne).toHaveBeenCalledWith(Order, {
        where: { id: 103 },
        relations: ['items', 'items.variant', 'user'],
      });
      expect(h.inventoryService.releaseVariantStock).toHaveBeenCalledWith(
        { variantId: 20, quantity: 4, referenceType: 'order', referenceId: 103 },
        7,
      );
    });
  });

  describe('Items 4 & 5 — Order entity idempotency_key mapping & PostgreSQL unique fallback', () => {
    it('maps idempotency_key column and partial unique index UQ_orders_user_idempotency_key on Order entity', () => {
      const storage = getMetadataArgsStorage();
      const col = storage.columns.find(
        (c) => c.target === Order && c.propertyName === 'idempotency_key',
      );
      expect(col).toBeDefined();
      expect(col?.options.nullable).toBe(true);
      expect(col?.options.length).toBe(128);

      const idx = storage.indices.find(
        (i) => i.target === Order && i.name === 'UQ_orders_user_idempotency_key',
      );
      expect(idx).toBeDefined();
      expect(idx?.unique).toBe(true);
      expect(idx?.where).toBe('"idempotency_key" IS NOT NULL');
    });

    it('returns existing order from PostgreSQL backstop before reserving stock when key already exists', async () => {
      const h = createHarness();
      const existing = { id: 88, order_number: 'MM-EXISTING', idempotency_key: 'idem-order-123456' };
      h.orderRepo.findOne.mockResolvedValue(existing);

      const result = await h.service.create(
        7,
        {
          items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
          shipping_address: 'Dhaka',
          shipping_phone: '01700000000',
        },
        'idem-order-123456',
      );

      expect(result).toBe(existing);
      expect(h.inventoryService.reserveVariantStock).not.toHaveBeenCalled();
      expect(h.queryRunner.startTransaction).not.toHaveBeenCalled();
    });

    it('recovers from concurrent PostgreSQL 23505 unique violation by rolling back, releasing stock, and returning the winning order', async () => {
      const h = createHarness();
      const winningOrder = {
        id: 89,
        order_number: 'MM-WINNING',
        idempotency_key: 'idem-race-123456',
      };
      h.orderRepo.findOne
        .mockResolvedValueOnce(null) // pre-check miss under race
        .mockResolvedValueOnce(winningOrder); // recovery lookup after 23505

      const variant = {
        id: 20,
        sku: 'RICE-5KG',
        name: '5 kg',
        price: 120,
        compare_at_price: 150,
        unit: 'kg',
        quantity: 5,
        attribute_values: [],
      };
      h.manager.findOne
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(variant);
      h.manager.save.mockRejectedValueOnce({
        code: '23505',
        constraint: 'UQ_orders_user_idempotency_key',
      });

      const result = await h.service.create(
        7,
        {
          items: [{ product_id: 10, variant_id: 20, quantity: 2 }],
          shipping_address: 'Dhaka',
          shipping_phone: '01700000000',
        },
        'idem-race-123456',
      );

      expect(h.queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
      expect(h.inventoryService.releaseVariantStock).toHaveBeenCalledWith({
        variantId: 20,
        quantity: 2,
        referenceType: 'order',
      });
      expect(result).toBe(winningOrder);
    });

    it('throws ConflictException if 23505 occurs and winning order cannot be retrieved', async () => {
      const h = createHarness();
      h.orderRepo.findOne.mockResolvedValue(null);
      const variant = {
        id: 20,
        sku: 'RICE-5KG',
        name: '5 kg',
        price: 120,
        compare_at_price: null,
        unit: 'kg',
        quantity: 5,
        attribute_values: [],
      };
      h.manager.findOne
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(variant);
      h.manager.save.mockRejectedValueOnce({
        driverError: { code: '23505', constraint: 'UQ_orders_user_idempotency_key' },
      });

      await expect(
        h.service.create(
          7,
          {
            items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
            shipping_address: 'Dhaka',
            shipping_phone: '01700000000',
          },
          'idem-race-missing',
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects malformed Idempotency-Key with 400 even when called directly on OrdersService', async () => {
      const h = createHarness();
      await expect(
        h.service.create(
          7,
          {
            items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
            shipping_address: 'Dhaka',
            shipping_phone: '01700000000',
          },
          'short',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
