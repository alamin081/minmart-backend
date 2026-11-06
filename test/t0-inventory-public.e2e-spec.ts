/**
 * ============================================================
 * T0 ACR-008 — public inventory reads
 * ============================================================
 *
 * Real InventoryController + InventoryService, real JwtAuthGuard (global)
 * and the main.ts pipe and interceptors. Repositories are doubles.
 *
 * GET /inventory/product/:id stays public — the web storefront product
 * page reads stock, reserved_stock, low_stock_threshold and variant.id
 * from it (app/(public)/products/[id]/page.tsx). Non-staff callers now get
 * those availability fields only: no warehouse row, no variant details
 * (cost_price, sku, barcode).
 *
 * GET /inventory/variant/:id keeps its totals for everyone (the mobile
 * app reads them, D-109); the per-warehouse breakdown is staff-only.
 */

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import * as request from 'supertest';

import { InventoryController } from '../src/inventory/inventory.controller';
import { InventoryService } from '../src/inventory/inventory.service';
import { WarehouseStock } from '../src/inventory/entities/inventory.entity';
import { StockMovement } from '../src/inventory/entities/stock-movement.entity';
import { InventoryBatch } from '../src/inventory/entities/inventory-batch.entity';
import { ProductVariant } from '../src/products/entities/product-variant.entity';
import { Product } from '../src/products/entities/product.entity';
import { Role } from '../src/common/enums/role.enum';
import { applyMainPipeline, authProviders, bearer, collectKeys } from './t0-harness';

const WAREHOUSE = {
  id: 3, name: 'Chattogram Hub', code: 'CTG-1', address: '12 Port Road', latitude: 22.33, longitude: 91.83, radius_km: 7,
};

function stockRow(id: number, variantId: number, stock: number, reserved: number) {
  return {
    id, store_id: 1, stock, reserved_stock: reserved, low_stock_threshold: 10, status: 'IN_STOCK', version: 4,
    created_at: new Date('2026-01-01T00:00:00Z'), updated_at: new Date('2026-01-02T00:00:00Z'),
    variant: { id: variantId, name: '1 kg', sku: `SKU-${variantId}`, barcode: '123', price: '80.00', cost_price: '55.00' },
    warehouse: WAREHOUSE,
  };
}

/** Keys a non-staff caller must never receive from these routes. */
const INTERNAL = ['cost_price', 'warehouse', 'warehouse_id', 'warehouse_name', 'code', 'latitude', 'longitude', 'radius_km', 'sku', 'barcode'];

describe('T0 ACR-008 — /inventory/product/:id and /inventory/variant/:id', () => {
  let app: INestApplication;
  const stockRepo = { find: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryController],
      providers: [
        InventoryService,
        { provide: getRepositoryToken(WarehouseStock), useValue: stockRepo },
        { provide: getRepositoryToken(StockMovement), useValue: {} },
        { provide: getRepositoryToken(InventoryBatch), useValue: {} },
        { provide: getRepositoryToken(ProductVariant), useValue: {} },
        { provide: getRepositoryToken(Product), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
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
    stockRepo.find.mockResolvedValue([stockRow(1, 50, 20, 5), stockRow(2, 51, 3, 3)]);
  });

  const get = (path: string, auth?: string) => {
    const r = request(app.getHttpServer()).get(path);
    return auth ? r.set('Authorization', auth) : r;
  };

  const NON_STAFF: Array<[string, string | undefined]> = [
    ['anonymous', undefined],
    ['customer', bearer(Role.USER, 5)],
    ['delivery agent', bearer(Role.DELIVERY_AGENT, 6)],
  ];
  const STAFF: Array<[string, string]> = [
    ['MANAGER', bearer(Role.MANAGER, 3)],
    ['ADMIN', bearer(Role.ADMIN, 2)],
  ];

  describe('GET /inventory/product/:id', () => {
    it.each(NON_STAFF)('%s: availability only', async (_who, auth) => {
      const res = await get('/inventory/product/104', auth).expect(200);
      const keys = collectKeys(res.body.data);
      for (const k of INTERNAL) expect(keys.has(k)).toBe(false);
      expect(res.body.data).toEqual([
        { id: 1, variant_id: 50, variant: { id: 50 }, stock: 20, reserved_stock: 5, available: 15, low_stock_threshold: 10, status: 'IN_STOCK' },
        { id: 2, variant_id: 51, variant: { id: 51 }, stock: 3, reserved_stock: 3, available: 0, low_stock_threshold: 10, status: 'IN_STOCK' },
      ]);
    });

    it.each(STAFF)('%s: full rows (warehouse, variant, cost_price)', async (_who, auth) => {
      const res = await get('/inventory/product/104', auth).expect(200);
      expect(res.body.data[0].warehouse).toEqual(WAREHOUSE);
      expect(res.body.data[0].variant.cost_price).toBe('55.00');
    });
  });

  describe('GET /inventory/variant/:id', () => {
    it.each(NON_STAFF)('%s: totals, no warehouse breakdown', async (_who, auth) => {
      const res = await get('/inventory/variant/50', auth).expect(200);
      expect(res.body.data).toEqual({ variant_id: 50, total_stock: 23, reserved: 8, available: 15, warehouses: [] });
    });

    it.each(STAFF)('%s: per-warehouse breakdown', async (_who, auth) => {
      const res = await get('/inventory/variant/50', auth).expect(200);
      expect(res.body.data.available).toBe(15);
      expect(res.body.data.warehouses).toHaveLength(2);
      expect(res.body.data.warehouses[0]).toMatchObject({ warehouse_id: 3, warehouse_name: 'Chattogram Hub' });
    });

    it('an unknown variant is still a zero summary for everyone', async () => {
      stockRepo.find.mockResolvedValue([]);
      const res = await get('/inventory/variant/999').expect(200);
      expect(res.body.data).toEqual({ variant_id: 999, total_stock: 0, reserved: 0, available: 0, warehouses: [] });
    });
  });

  it('staff-only inventory routes still refuse customers', async () => {
    await get('/inventory/stock', bearer(Role.USER, 5)).expect(403);
    await get('/inventory/variant/50/movements', bearer(Role.USER, 5)).expect(403);
    await get('/inventory/stock').expect(401);
  });
});
