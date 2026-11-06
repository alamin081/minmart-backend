/**
 * ============================================================
 * T0 S1 — product image writes are staff-only
 * ============================================================
 *
 * Real ProductImagesController, real ProductImagesService, real
 * JwtAuthGuard (global) and RolesGuard; repositories and StorageService
 * are doubles. No database or storage is touched.
 *
 * Covers, for POST /product-images/:productId, PATCH /:id/primary and
 * DELETE /:id:
 *   - no token → 401, customer and delivery agent → 403, and the service
 *     never touches a repository or storage for them
 *   - MANAGER, ADMIN and SUPER_ADMIN → success
 *   - GET /product-images/file/:id stays public (302 to the serving URL)
 */

// StorageService is a double here; its real module imports the ESM-only
// `uuid` build, which the e2e Jest config does not transform.
jest.mock('../src/storage/storage.service', () => ({ StorageService: class StorageService {} }));

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';

import { ProductImagesController } from '../src/product-images/product-images.controller';
import { ProductImagesService } from '../src/product-images/product-images.service';
import { ProductImage } from '../src/product-images/entities/product-image.entity';
import { Product } from '../src/products/entities/product.entity';
import { StorageService } from '../src/storage/storage.service';
import { Role } from '../src/common/enums/role.enum';
import { applyMainPipeline, authProviders, bearer } from './t0-harness';

const PRODUCT_ID = 104;
const IMAGE_ID = 217;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

describe('T0 S1 — /product-images write routes', () => {
  let app: INestApplication;
  let imageRepo: Record<string, jest.Mock>;
  let productRepo: Record<string, jest.Mock>;
  let storage: Record<string, jest.Mock>;

  beforeAll(async () => {
    const qb = { update: jest.fn(), set: jest.fn(), where: jest.fn(), execute: jest.fn() };
    qb.update.mockReturnValue(qb);
    qb.set.mockReturnValue(qb);
    qb.where.mockReturnValue(qb);
    qb.execute.mockResolvedValue({ affected: 1 });

    imageRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((v) => v),
      save: jest.fn(async (v) => ({ id: IMAGE_ID, ...v })),
      remove: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
    };
    productRepo = { findOne: jest.fn() };
    storage = {
      upload: jest.fn(async () => ({ id: 31, url: '/api/v1/storage/file/x.png' })),
      delete: jest.fn(),
      getServingUrl: jest.fn(async () => 'https://bucket.example/x.png?sig=1'),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProductImagesController],
      providers: [
        ProductImagesService,
        { provide: getRepositoryToken(ProductImage), useValue: imageRepo },
        { provide: getRepositoryToken(Product), useValue: productRepo },
        { provide: StorageService, useValue: storage },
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
    productRepo.findOne.mockResolvedValue({ id: PRODUCT_ID, name: 'Rasmalai' });
    imageRepo.findOne.mockResolvedValue({ id: IMAGE_ID, media_asset_id: 31, product: { id: PRODUCT_ID }, sort_order: 2 });
  });

  const server = () => app.getHttpServer();
  const upload = (auth?: string) => {
    const r = request(server()).post(`/product-images/${PRODUCT_ID}`).attach('file', PNG, 'a.png');
    return auth ? r.set('Authorization', auth) : r;
  };
  const setPrimary = (auth?: string) => {
    const r = request(server()).patch(`/product-images/${IMAGE_ID}/primary`);
    return auth ? r.set('Authorization', auth) : r;
  };
  const remove = (auth?: string) => {
    const r = request(server()).delete(`/product-images/${IMAGE_ID}`);
    return auth ? r.set('Authorization', auth) : r;
  };
  const writes: Array<[string, (auth?: string) => request.Test]> = [
    ['POST /product-images/:productId', upload],
    ['PATCH /product-images/:id/primary', setPrimary],
    ['DELETE /product-images/:id', remove],
  ];

  function expectNothingTouched() {
    expect(productRepo.findOne).not.toHaveBeenCalled();
    expect(imageRepo.findOne).not.toHaveBeenCalled();
    expect(imageRepo.save).not.toHaveBeenCalled();
    expect(imageRepo.remove).not.toHaveBeenCalled();
    expect(imageRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(storage.upload).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
  }

  describe.each(writes)('%s', (_name, call) => {
    it('without a token → 401', async () => {
      await call().expect(401);
      expectNothingTouched();
    });

    it('with a customer token → 403', async () => {
      await call(bearer(Role.USER, 5)).expect(403);
      expectNothingTouched();
    });

    it('with a delivery agent token → 403', async () => {
      await call(bearer(Role.DELIVERY_AGENT, 6)).expect(403);
      expectNothingTouched();
    });

    it.each([[Role.MANAGER], [Role.ADMIN], [Role.SUPER_ADMIN]])('with a %s token → success', async (role) => {
      const res = await call(bearer(role, 9));
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
  });

  it('staff upload stores the file and links it to the product', async () => {
    await upload(bearer(Role.ADMIN, 9)).expect(201);
    expect(storage.upload).toHaveBeenCalledWith(PNG, expect.objectContaining({ ownerType: 'product', ownerId: PRODUCT_ID }));
    expect(imageRepo.save).toHaveBeenCalled();
  });

  it('staff delete removes the image and its media asset', async () => {
    await remove(bearer(Role.MANAGER, 9)).expect(200);
    expect(storage.delete).toHaveBeenCalledWith(31);
    expect(imageRepo.remove).toHaveBeenCalled();
  });

  it('a customer cannot probe ids: a missing image is still 403, never 404', async () => {
    imageRepo.findOne.mockResolvedValue(null);
    await request(server()).delete('/product-images/999999999').set('Authorization', bearer(Role.USER, 5)).expect(403);
  });

  describe('GET /product-images/file/:id stays public', () => {
    it('anonymous → 302 to the serving URL', async () => {
      const res = await request(server()).get(`/product-images/file/${IMAGE_ID}`).expect(302);
      expect(res.headers.location).toBe('https://bucket.example/x.png?sig=1');
    });

    it('with a customer token → 302 as well', async () => {
      await request(server()).get(`/product-images/file/${IMAGE_ID}`).set('Authorization', bearer(Role.USER, 5)).expect(302);
    });
  });
});
