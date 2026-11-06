/**
 * ============================================================
 * T0 — catalog visibility (E5, E6, ACR-005, ACR-006)
 * ============================================================
 *
 * Real ProductsController + ProductsService, real JwtAuthGuard (global),
 * real RolesGuard, and the main.ts pipe and interceptors. The query
 * builder and repositories are doubles that record what was asked.
 *
 * Covers:
 *   (a) include_deleted / status are ignored for anonymous and customer
 *       callers (any value, incl. "false" and "1"); staff get them, and
 *       "false" no longer means true
 *   (b) GET /products/:id: a non-ACTIVE product is 404 for anonymous and
 *       customers, 200 for staff
 *   (c) cost_price is absent for anonymous, customer and delivery agent on
 *       /products, /products/:id and /products/:id/variants; present for staff
 *   (d) a bad or expired token on a public route is anonymous, not 401
 *   (e) in_stock=true filters on warehouse_stock
 */

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import * as request from 'supertest';

import { ProductsController } from '../src/products/products.controller';
import { ProductsService } from '../src/products/products.service';
import { Product } from '../src/products/entities/product.entity';
import { ProductVariant } from '../src/products/entities/product-variant.entity';
import { ProductAttribute } from '../src/products/entities/product-attribute.entity';
import { ProductAttributeValue } from '../src/products/entities/product-attribute-value.entity';
import { ProductVariantAttributeValue } from '../src/products/entities/product-variant-attribute-value.entity';
import { ProductTag } from '../src/products/entities/product-tag.entity';
import { Role } from '../src/common/enums/role.enum';
import { applyMainPipeline, authProviders, bearer, collectKeys, expiredBearer } from './t0-harness';

function variant(id: number) {
  return {
    id, name: '1 kg', sku: `SKU-${id}`, price: '80.00', cost_price: '55.00', compare_at_price: '100.00',
    weight: null, quantity: '1', unit: 'kg', barcode: null, is_active: true, sort_order: 0, attribute_values: [],
  };
}

function product(id: number, status = 'ACTIVE') {
  return {
    id, name: `Product ${id}`, slug: `product-${id}`, status, is_featured: false,
    created_at: new Date('2026-01-01T00:00:00Z'), updated_at: new Date('2026-01-01T00:00:00Z'),
    images: [], inventory: [], tags: [], category: null, brand: null,
    variants: [variant(id * 10)],
  };
}

/** What the last list query asked for. */
let wheres: Array<[string, unknown]> = [];
let withDeleted = false;

function queryBuilder() {
  const qb: Record<string, jest.Mock> = {};
  for (const m of ['leftJoinAndSelect', 'skip', 'take', 'orderBy', 'addSelect']) qb[m] = jest.fn(() => qb);
  qb.withDeleted = jest.fn(() => { withDeleted = true; return qb; });
  qb.andWhere = jest.fn((cond: string, params?: unknown) => { wheres.push([cond, params]); return qb; });
  qb.getManyAndCount = jest.fn(async () => [[product(1)], 1]);
  return qb;
}

describe('T0 — catalog visibility', () => {
  let app: INestApplication;
  const productRepo = { createQueryBuilder: jest.fn(queryBuilder), findOne: jest.fn() };
  const variantRepo = { find: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [
        ProductsService,
        { provide: getRepositoryToken(Product), useValue: productRepo },
        { provide: getRepositoryToken(ProductVariant), useValue: variantRepo },
        { provide: getRepositoryToken(ProductAttribute), useValue: {} },
        { provide: getRepositoryToken(ProductAttributeValue), useValue: {} },
        { provide: getRepositoryToken(ProductVariantAttributeValue), useValue: {} },
        { provide: getRepositoryToken(ProductTag), useValue: {} },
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
    jest.clearAllMocks();
    wheres = [];
    withDeleted = false;
  });

  const get = (path: string, auth?: string) => {
    const r = request(app.getHttpServer()).get(path);
    return auth ? r.set('Authorization', auth) : r;
  };
  const statusFilter = () => wheres.find(([c]) => c.startsWith('product.status'))?.[1];
  const trashFilter = () => wheres.some(([c]) => c.includes('deleted_at IS NOT NULL'));

  const NON_STAFF: Array<[string, string | undefined]> = [
    ['anonymous', undefined],
    ['customer', bearer(Role.USER, 5)],
    ['delivery agent', bearer(Role.DELIVERY_AGENT, 6)],
  ];
  const STAFF: Array<[string, string]> = [
    ['MANAGER', bearer(Role.MANAGER, 3)],
    ['ADMIN', bearer(Role.ADMIN, 2)],
    ['SUPER_ADMIN', bearer(Role.SUPER_ADMIN, 1)],
  ];

  // ─── (a) ACR-005 ──────────────────────────────────────────

  describe('GET /products — include_deleted and status (ACR-005)', () => {
    describe.each(NON_STAFF)('%s', (_who, auth) => {
      it.each([['true'], ['false'], ['1'], ['0']])('include_deleted=%s never lists the trash', async (v) => {
        await get(`/products?include_deleted=${v}`, auth).expect(200);
        expect(withDeleted).toBe(false);
        expect(trashFilter()).toBe(false);
        expect(statusFilter()).toEqual({ status: 'ACTIVE' });
      });

      it('status=INACTIVE is ignored (ACTIVE only)', async () => {
        await get('/products?status=INACTIVE', auth).expect(200);
        expect(statusFilter()).toEqual({ status: 'ACTIVE' });
      });
    });

    describe.each(STAFF)('%s', (_who, auth) => {
      it('include_deleted=true lists the trash', async () => {
        await get('/products?include_deleted=true', auth).expect(200);
        expect(withDeleted).toBe(true);
        expect(trashFilter()).toBe(true);
      });

      it('include_deleted=false does not', async () => {
        await get('/products?include_deleted=false', auth).expect(200);
        expect(withDeleted).toBe(false);
      });

      it('status=INACTIVE is honoured (admin product list filter)', async () => {
        await get('/products?status=INACTIVE', auth).expect(200);
        expect(statusFilter()).toEqual({ status: 'INACTIVE' });
      });
    });

    it('GET /products/trash stays staff-only', async () => {
      await get('/products/trash', bearer(Role.USER, 5)).expect(403);
      await get('/products/trash').expect(401);
      await get('/products/trash', bearer(Role.MANAGER, 3)).expect(200);
      expect(withDeleted).toBe(true);
    });
  });

  // ─── (b) E6 ───────────────────────────────────────────────

  describe('GET /products/:id — inactive products (E6)', () => {
    beforeEach(() => productRepo.findOne.mockResolvedValue(product(7, 'INACTIVE')));

    it.each(NON_STAFF)('%s → 404', async (_who, auth) => {
      const res = await get('/products/7', auth).expect(404);
      expect(JSON.stringify(res.body)).not.toContain('Product 7');
    });

    it.each(STAFF)('%s → 200', async (_who, auth) => {
      const res = await get('/products/7', auth).expect(200);
      expect(res.body.data.status).toBe('INACTIVE');
    });

    it('an ACTIVE product is 200 for anonymous callers', async () => {
      productRepo.findOne.mockResolvedValue(product(8));
      await get('/products/8').expect(200);
    });
  });

  // ─── (c) E5 ───────────────────────────────────────────────

  describe('cost_price (E5)', () => {
    beforeEach(() => {
      productRepo.findOne.mockResolvedValue(product(8));
      variantRepo.find.mockResolvedValue([variant(80)]);
    });

    const routes = ['/products', '/products/8', '/products/8/variants'];

    describe.each(NON_STAFF)('%s', (_who, auth) => {
      it.each(routes.map((r) => [r]))('%s has no cost_price', async (path) => {
        const res = await get(path, auth).expect(200);
        expect(collectKeys(res.body).has('cost_price')).toBe(false);
        // the customer still gets the selling price
        expect(JSON.stringify(res.body)).toMatch(/"price":("80\.00"|80)/);
      });
    });

    describe.each(STAFF)('%s', (_who, auth) => {
      it.each(routes.map((r) => [r]))('%s keeps cost_price', async (path) => {
        const res = await get(path, auth).expect(200);
        expect(collectKeys(res.body).has('cost_price')).toBe(true);
      });
    });
  });

  // ─── (d) bad tokens on public routes ──────────────────────

  describe('bad tokens on a public route', () => {
    beforeEach(() => productRepo.findOne.mockResolvedValue(product(8)));

    it('an expired staff token is anonymous: 200, no cost_price', async () => {
      const res = await get('/products/8', expiredBearer(Role.ADMIN)).expect(200);
      expect(collectKeys(res.body).has('cost_price')).toBe(false);
    });

    it('a garbage token is anonymous: 200, trash ignored', async () => {
      await get('/products?include_deleted=true', 'Bearer not-a-jwt').expect(200);
      expect(withDeleted).toBe(false);
    });
  });

  // ─── (e) ACR-006 ──────────────────────────────────────────

  it('in_stock=true filters on warehouse_stock (not the legacy inventory table)', async () => {
    await get('/products?in_stock=true').expect(200);
    const stock = wheres.find(([c]) => c.includes('stock - '));
    expect(stock?.[0]).toContain('FROM warehouse_stock ws');
    expect(stock?.[0]).not.toMatch(/FROM inventory\b/);
  });
});
