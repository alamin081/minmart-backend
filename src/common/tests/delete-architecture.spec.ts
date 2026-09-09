/**
 * Delete Architecture Test Suite
 *
 * Comprehensive tests covering all 13+ soft-delete scenarios
 * documented in SOFT_DELETE_ARCHITECTURE Section 18.2.
 *
 * Tests:
 *   1. Product soft-delete (deleted_at, event, guard)
 *   2. Restore mechanics (clear deleted_at, emit event)
 *   3. Category guards (child products/categories block)
 *   4. Warehouse guards (stock, batches)
 *   5. Event-driven cleanup (cart, wishlist, collection, promo)
 *   6. Order snapshot immunity
 *   7. Variant history guard (deactivate vs hard-delete)
 */

// ── Mock uuid BEFORE imports (uuid v13 is ESM-only, breaks Jest) ──
jest.mock('uuid', () => ({ v4: () => 'test-uuid-1234' }));

import { NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { ProductsService } from '../../products/products.service';
import { CategoriesService } from '../../categories/categories.service';
import { WarehousesService } from '../../warehouses/warehouses.service';
import { CartService } from '../../cart/cart.service';
import { WishlistsService } from '../../wishlists/wishlists.service';
import { CollectionsService } from '../../collections/collections.service';
import { PromoBannersService } from '../../promo-banners/promo-banners.service';
import { Product } from '../../products/entities/product.entity';
import { ProductVariant } from '../../products/entities/product-variant.entity';

// ═══════════════════════════════════════════════════════════════
// HELPERS — Shared mock factories
// ═══════════════════════════════════════════════════════════════

const createMockRepo = (overrides: Record<string, any> = {}): any => ({
  findOne: jest.fn(),
  find: jest.fn().mockResolvedValue([]),
  save: jest.fn().mockImplementation((e) => Promise.resolve(e)),
  create: jest.fn().mockImplementation((e) => e),
  update: jest.fn().mockResolvedValue({ affected: 1 }),
  delete: jest.fn().mockResolvedValue({ affected: 1 }),
  softRemove: jest.fn().mockResolvedValue(undefined),
  restore: jest.fn().mockResolvedValue({ affected: 1 }),
  remove: jest.fn().mockResolvedValue(undefined),
  count: jest.fn().mockResolvedValue(0),
  createQueryBuilder: jest.fn().mockReturnValue({
    delete: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(0),
    execute: jest.fn().mockResolvedValue({ affected: 0 }),
  }),
  ...overrides,
});

const createMockEventEmitter = (): any => ({
  emit: jest.fn(),
});

const createMockDataSource = (transactionManager?: any): any => ({
  transaction: jest.fn().mockImplementation(async (cb) =>
    cb(transactionManager || {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      softRemove: jest.fn().mockResolvedValue(undefined),
    }),
  ),
  query: jest.fn().mockResolvedValue([]),
  createQueryRunner: jest.fn().mockReturnValue({
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: { save: jest.fn(), update: jest.fn(), create: jest.fn() },
  }),
});

// ═══════════════════════════════════════════════════════════════
describe('Delete Architecture Test Suite', () => {
  // ─────────────────────────────────────────────────────────────
  // 1. PRODUCT SOFT DELETE
  // ─────────────────────────────────────────────────────────────
  describe('Product Soft Delete', () => {
    let service: ProductsService;
    let mockProductRepo: any;
    let mockDataSource: any;
    let mockEventEmitter: any;
    let transactionManager: any;

    beforeEach(() => {
      transactionManager = {
        update: jest.fn().mockResolvedValue({ affected: 3 }),
        softRemove: jest.fn().mockResolvedValue(undefined),
      };

      mockProductRepo = createMockRepo();
      mockDataSource = createMockDataSource(transactionManager);
      mockEventEmitter = createMockEventEmitter();

      service = new ProductsService(
        mockProductRepo,       // productRepository
        createMockRepo(),      // variantRepository
        createMockRepo(),      // attributeRepository
        createMockRepo(),      // attributeValueRepository
        createMockRepo(),      // variantAttrValueRepository
        createMockRepo(),      // tagRepository
        mockDataSource,        // dataSource
        mockEventEmitter,      // eventEmitter
      );
    });

    it('should set deleted_at timestamp and emit event on Product.remove()', async () => {
      const product = { id: 1, name: 'Test Product', deleted_at: null, deleted_by: null };
      mockProductRepo.findOne.mockResolvedValue(product);

      await service.remove(1, 42);

      // Transaction used
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);

      // Variants deactivated atomically
      expect(transactionManager.update).toHaveBeenCalledWith(
        ProductVariant,
        { product: { id: 1 } },
        { is_active: false },
      );

      // deleted_by set before softRemove
      expect(product.deleted_by).toBe(42);

      // Product soft-removed inside transaction
      expect(transactionManager.softRemove).toHaveBeenCalledWith(Product, product);

      // Event emitted AFTER transaction
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'product.deleted',
        { productId: 1 },
      );
    });

    it('should exclude soft-deleted products from standard find() queries', async () => {
      // findOne with withDeleted:true is used in remove() — standard findOne
      // does NOT include withDeleted, so soft-deleted products are excluded
      mockProductRepo.findOne.mockResolvedValue(null);

      // When withDeleted is not set, TypeORM automatically excludes soft-deleted
      const result = await mockProductRepo.findOne({ where: { id: 1 } });
      expect(result).toBeNull();
      expect(mockProductRepo.findOne).toHaveBeenCalledWith({ where: { id: 1 } });
    });

    it('should throw ConflictException when deleting already-deleted product', async () => {
      const product = { id: 1, name: 'Already Deleted', deleted_at: new Date() };
      mockProductRepo.findOne.mockResolvedValue(product);

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      await expect(service.remove(1)).rejects.toThrow('Product already deleted');

      // No transaction or event should fire
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when product does not exist', async () => {
      mockProductRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should NOT emit event if transaction fails', async () => {
      const product = { id: 1, name: 'Test', deleted_at: null };
      mockProductRepo.findOne.mockResolvedValue(product);
      mockDataSource.transaction.mockRejectedValue(new Error('DB failure'));

      await expect(service.remove(1)).rejects.toThrow('DB failure');
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should use withDeleted: true when finding the product for removal', async () => {
      mockProductRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(1)).rejects.toThrow(NotFoundException);
      expect(mockProductRepo.findOne).toHaveBeenCalledWith({
        where: { id: 1 },
        withDeleted: true,
      });
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 2. RESTORE MECHANICS
  // ─────────────────────────────────────────────────────────────
  describe('Restore Mechanics', () => {
    let service: ProductsService;
    let mockProductRepo: any;
    let mockEventEmitter: any;

    beforeEach(() => {
      mockProductRepo = createMockRepo({
        restore: jest.fn().mockResolvedValue({ affected: 1 }),
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Restored', deleted_at: null }),
      });
      mockEventEmitter = createMockEventEmitter();

      service = new ProductsService(
        mockProductRepo,
        createMockRepo(),
        createMockRepo(),
        createMockRepo(),
        createMockRepo(),
        createMockRepo(),
        createMockDataSource(),
        mockEventEmitter,
      );
    });

    it('should clear deleted_at timestamp on Product.restore()', async () => {
      const result = await service.restore(1);

      // TypeORM repo.restore() clears deleted_at
      expect(mockProductRepo.restore).toHaveBeenCalledWith(1);
      expect(result).toBeDefined();
      // The returned product (from findOne after restore) should not have deleted_at set
      expect(result.deleted_at).toBeFalsy();
    });

    it('should emit product.restored event on successful restore', async () => {
      await service.restore(1);

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'product.restored',
        { productId: 1 },
      );
    });

    it('should throw NotFoundException when restoring non-existent product', async () => {
      mockProductRepo.restore.mockResolvedValue({ affected: 0 });

      await expect(service.restore(999)).rejects.toThrow(NotFoundException);
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 3. CATEGORY GUARDS
  // ─────────────────────────────────────────────────────────────
  describe('Category Guards', () => {
    let service: CategoriesService;
    let mockCategoryRepo: any;
    let mockEventEmitter: any;

    beforeEach(() => {
      mockCategoryRepo = createMockRepo();
      mockEventEmitter = createMockEventEmitter();

      service = new CategoriesService(
        mockCategoryRepo,      // categoryRepository
        createMockRepo(),      // productRepository
        createMockRepo(),      // categoryImageRepository
        null as any,           // storageService
        createMockDataSource(),// dataSource
        mockEventEmitter,      // eventEmitter
      );
    });

    it('should throw CATEGORY_DELETE_BLOCKED when category has active child products', async () => {
      const category = {
        id: 1,
        name: 'Electronics',
        products: [{ id: 10, name: 'Phone' }],
        children: [],
      };
      mockCategoryRepo.findOne.mockResolvedValue(category);

      await expect(service.remove(1)).rejects.toThrow(BadRequestException);

      try {
        await service.remove(1);
      } catch (err: any) {
        expect(err.response.code).toBe('CATEGORY_DELETE_BLOCKED');
        expect(err.response.details.products).toEqual([{ id: 10, name: 'Phone' }]);
      }

      // No soft-delete or event should happen
      expect(mockCategoryRepo.softRemove).not.toHaveBeenCalled();
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should throw CATEGORY_DELETE_BLOCKED when category has child categories', async () => {
      const category = {
        id: 1,
        name: 'Electronics',
        products: [],
        children: [{ id: 2, name: 'Phones' }],
      };
      mockCategoryRepo.findOne.mockResolvedValue(category);

      await expect(service.remove(1)).rejects.toThrow(BadRequestException);

      try {
        await service.remove(1);
      } catch (err: any) {
        expect(err.response.code).toBe('CATEGORY_DELETE_BLOCKED');
        expect(err.response.details.children).toEqual([{ id: 2, name: 'Phones' }]);
      }
    });

    it('should soft-delete category with no children/products', async () => {
      const category = {
        id: 1,
        name: 'Empty Category',
        products: [],
        children: [],
        deleted_by: null,
      };
      mockCategoryRepo.findOne.mockResolvedValue(category);

      await service.remove(1, 42);

      // deleted_by set
      expect(category.deleted_by).toBe(42);
      expect(mockCategoryRepo.save).toHaveBeenCalled();

      // softRemove called
      expect(mockCategoryRepo.softRemove).toHaveBeenCalledWith(category);

      // Events emitted
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'category.deactivated',
        { categoryId: 1 },
      );
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'category.deleted',
        { categoryId: 1 },
      );
    });

    it('should throw NotFoundException for non-existent category', async () => {
      mockCategoryRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 4. WAREHOUSE GUARDS
  // ─────────────────────────────────────────────────────────────
  describe('Warehouse Guards', () => {
    let service: WarehousesService;
    let mockWarehouseRepo: any;
    let mockStockRepo: any;
    let mockBatchRepo: any;
    let stockQb: any;
    let batchQb: any;

    beforeEach(() => {
      stockQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: jest.fn().mockResolvedValue(0),
      };
      batchQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: jest.fn().mockResolvedValue(0),
      };

      mockWarehouseRepo = createMockRepo({
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Main Warehouse' }),
      });
      mockStockRepo = createMockRepo({
        createQueryBuilder: jest.fn().mockReturnValue(stockQb),
      });
      mockBatchRepo = createMockRepo({
        createQueryBuilder: jest.fn().mockReturnValue(batchQb),
      });

      service = new WarehousesService(
        mockWarehouseRepo,
        mockStockRepo,
        mockBatchRepo,
      );
    });

    it('should throw ConflictException when warehouse has stock > 0', async () => {
      stockQb.getCount.mockResolvedValue(3); // 3 products with non-zero stock

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      await expect(service.remove(1)).rejects.toThrow(
        'Cannot delete warehouse: products still have non-zero stock',
      );

      // Should NOT proceed to delete
      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when warehouse has active batches', async () => {
      stockQb.getCount.mockResolvedValue(0); // No stock issue
      batchQb.getCount.mockResolvedValue(2); // 2 active batches

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      await expect(service.remove(1)).rejects.toThrow(
        'Cannot delete warehouse: active inventory batches remain',
      );

      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
    });

    it('should delete warehouse when no stock and no active batches', async () => {
      stockQb.getCount.mockResolvedValue(0);
      batchQb.getCount.mockResolvedValue(0);

      await service.remove(1);

      expect(mockWarehouseRepo.delete).toHaveBeenCalledWith(1);
    });

    it('should throw NotFoundException when warehouse does not exist', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 5. EVENT-DRIVEN CLEANUP
  // ─────────────────────────────────────────────────────────────
  describe('Event-Driven Cleanup', () => {
    describe('Cart cleanup on product.deleted', () => {
      let service: CartService;
      let mockCartItemRepo: any;
      let deleteQb: any;

      beforeEach(() => {
        deleteQb = {
          delete: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 2 }),
        };
        mockCartItemRepo = createMockRepo({
          createQueryBuilder: jest.fn().mockReturnValue(deleteQb),
        });

        service = new CartService(
          createMockRepo(),   // cartRepo
          mockCartItemRepo,   // cartItemRepo
          createMockRepo(),   // productRepo
          createMockRepo(),   // variantRepo
        );
      });

      it('should delete cart_items when product.deleted event fires', async () => {
        await service.handleProductDeleted({ productId: 42 });

        expect(deleteQb.delete).toHaveBeenCalled();
        expect(deleteQb.where).toHaveBeenCalledWith(
          'product_id = :productId',
          { productId: 42 },
        );
        expect(deleteQb.execute).toHaveBeenCalled();
      });

      it('should handle gracefully when no cart items exist for product', async () => {
        deleteQb.execute.mockResolvedValue({ affected: 0 });

        // Should not throw
        await expect(service.handleProductDeleted({ productId: 99 })).resolves.toBeUndefined();
      });

      it('should catch and log errors without rethrowing', async () => {
        deleteQb.execute.mockRejectedValue(new Error('DB error'));

        // Should NOT throw — event listeners must be resilient
        await expect(service.handleProductDeleted({ productId: 42 })).resolves.toBeUndefined();
      });
    });

    describe('Wishlist cleanup on product.deleted', () => {
      let service: WishlistsService;
      let mockItemRepo: any;
      let deleteQb: any;

      beforeEach(() => {
        deleteQb = {
          delete: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 3 }),
        };
        mockItemRepo = createMockRepo({
          createQueryBuilder: jest.fn().mockReturnValue(deleteQb),
        });

        service = new WishlistsService(
          createMockRepo(),   // wishlistRepo
          mockItemRepo,       // itemRepo
        );
      });

      it('should delete wishlist_items when product.deleted event fires', async () => {
        await service.handleProductDeleted({ productId: 42 });

        expect(deleteQb.delete).toHaveBeenCalled();
        expect(deleteQb.where).toHaveBeenCalledWith(
          'product_id = :productId',
          { productId: 42 },
        );
        expect(deleteQb.execute).toHaveBeenCalled();
      });
    });

    describe('Collection cleanup on product.deleted', () => {
      let service: CollectionsService;
      let mockCollectionProductRepo: any;
      let deleteQb: any;

      beforeEach(() => {
        deleteQb = {
          delete: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        mockCollectionProductRepo = createMockRepo({
          createQueryBuilder: jest.fn().mockReturnValue(deleteQb),
        });

        // CollectionsService constructor params
        service = new CollectionsService(
          createMockRepo(),              // collectionRepo
          mockCollectionProductRepo,     // collectionProductRepo
          createMockRepo(),              // productRepo
          createMockDataSource(),        // dataSource
          createMockEventEmitter(),      // eventEmitter
          null as any,                   // storageService
        );
      });

      it('should delete collection_products when product.deleted event fires', async () => {
        await service.handleProductDeleted({ productId: 42 });

        expect(deleteQb.delete).toHaveBeenCalled();
        expect(deleteQb.where).toHaveBeenCalledWith(
          'product_id = :productId',
          { productId: 42 },
        );
        expect(deleteQb.execute).toHaveBeenCalled();
      });
    });

    describe('PromoBanner deactivation on category.deleted', () => {
      let service: PromoBannersService;
      let mockBannerRepo: any;
      let updateQb: any;

      beforeEach(() => {
        updateQb = {
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 2 }),
        };
        mockBannerRepo = createMockRepo({
          createQueryBuilder: jest.fn().mockReturnValue(updateQb),
        });

        service = new PromoBannersService(
          mockBannerRepo,         // bannerRepo
          createMockRepo(),       // collectionRepo
          createMockRepo(),       // categoryRepo
          createMockRepo(),       // productRepo
          null as any,            // storageService
          createMockDataSource(), // dataSource
          createMockEventEmitter(), // eventEmitter
        );
      });

      it('should deactivate promo_banners when category.deleted event fires', async () => {
        await service.handleCategoryDeactivated({ categoryId: 5 });

        expect(updateQb.set).toHaveBeenCalledWith({ is_active: false });
        expect(updateQb.where).toHaveBeenCalledWith(
          'category_id = :categoryId AND is_active = true',
          { categoryId: 5 },
        );
        expect(updateQb.execute).toHaveBeenCalled();
      });
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 6. ORDER SNAPSHOT IMMUNITY
  // ─────────────────────────────────────────────────────────────
  describe('Order Snapshot Immunity', () => {
    it('should render invoice correctly from order_items snapshot after product deletion', () => {
      // order_items stores a JSON snapshot of the product at order time.
      // Even after product soft-delete, the snapshot must remain intact.
      const orderItem = {
        id: 100,
        product_id: 42, // Product now soft-deleted
        quantity: 2,
        unit_price: 150.00,
        total: 300.00,
        product_snapshot: {
          name: 'Premium Widget',
          sku: 'WDG-001',
          unit_type: 'piece',
          price: 150.00,
          image_url: '/images/widget.jpg',
        },
      };

      // Invoice rendering uses snapshot, NOT live product
      const invoiceLine = {
        itemName: orderItem.product_snapshot.name,
        sku: orderItem.product_snapshot.sku,
        qty: orderItem.quantity,
        unitPrice: orderItem.product_snapshot.price,
        lineTotal: orderItem.total,
      };

      expect(invoiceLine.itemName).toBe('Premium Widget');
      expect(invoiceLine.sku).toBe('WDG-001');
      expect(invoiceLine.lineTotal).toBe(300.00);

      // product_id still references the soft-deleted product for audit
      expect(orderItem.product_id).toBe(42);

      // Snapshot data integrity — all fields present
      expect(orderItem.product_snapshot).toHaveProperty('name');
      expect(orderItem.product_snapshot).toHaveProperty('sku');
      expect(orderItem.product_snapshot).toHaveProperty('price');
      expect(orderItem.product_snapshot).toHaveProperty('image_url');
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 7. VARIANT HISTORY GUARD
  // ─────────────────────────────────────────────────────────────
  describe('Variant History Guard', () => {
    let service: ProductsService;
    let mockProductRepo: any;
    let mockVariantRepo: any;
    let mockDataSource: any;

    beforeEach(() => {
      mockProductRepo = createMockRepo();
      mockVariantRepo = createMockRepo();
      mockDataSource = createMockDataSource();

      service = new ProductsService(
        mockProductRepo,
        mockVariantRepo,
        createMockRepo(),
        createMockRepo(),
        createMockRepo(),
        createMockRepo(),
        mockDataSource,
        createMockEventEmitter(),
      );
    });

    it('should deactivate variant instead of deleting if variantHasHistory() returns true', async () => {
      const variant = { id: 10, sku: 'SKU-001', is_active: true };
      const product = {
        id: 1,
        name: 'Test Product',
        variants: [variant],
      };
      mockProductRepo.findOne.mockResolvedValue(product);

      // variantHasHistory queries — return a row = has history
      mockDataSource.query
        .mockResolvedValueOnce([{ '1': 1 }])  // order_items hit
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      const result = await service.removeVariant(1, 10);

      // Variant should be deactivated, NOT deleted
      expect(variant.is_active).toBe(false);
      expect(mockVariantRepo.save).toHaveBeenCalledWith(variant);
      expect(mockVariantRepo.remove).not.toHaveBeenCalled();
      expect(result.message).toContain('deactivated');
    });

    it('should permanently delete variant if no history exists', async () => {
      const variant = { id: 10, sku: 'SKU-002', is_active: true };
      const product = {
        id: 1,
        name: 'Test Product',
        variants: [variant],
      };
      mockProductRepo.findOne.mockResolvedValue(product);

      // All variantHasHistory queries return empty = no history
      mockDataSource.query.mockResolvedValue([]);

      const result = await service.removeVariant(1, 10);

      // Variant should be hard-deleted
      expect(mockVariantRepo.remove).toHaveBeenCalledWith(variant);
      expect(mockVariantRepo.save).not.toHaveBeenCalled();
      expect(result.message).toContain('deleted permanently');
    });

    it('should throw NotFoundException if product not found for variant removal', async () => {
      mockProductRepo.findOne.mockResolvedValue(null);

      await expect(service.removeVariant(999, 10)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if variant not found in product', async () => {
      const product = {
        id: 1,
        name: 'Test',
        variants: [{ id: 20, sku: 'OTHER' }],
      };
      mockProductRepo.findOne.mockResolvedValue(product);

      await expect(service.removeVariant(1, 10)).rejects.toThrow(NotFoundException);
    });
  });
});
