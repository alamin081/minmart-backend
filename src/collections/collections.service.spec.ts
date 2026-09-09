// Mock uuid before imports (uuid v13 is ESM-only, breaks Jest)
jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1234',
}));

import { CollectionsService } from './collections.service';
import { Logger } from '@nestjs/common';

/**
 * Unit tests for CollectionsService — handleProductDeleted() event listener.
 * Tests the cleanup logic that removes collection_products rows when
 * a product is soft-deleted.
 */
describe('CollectionsService', () => {
  let service: CollectionsService;
  let mockCollectionProductRepo: any;

  beforeEach(() => {
    // Mock the collectionProductRepo with a chainable query builder
    const mockQueryBuilder = {
      delete: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 0 }),
    };

    mockCollectionProductRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      _mockQueryBuilder: mockQueryBuilder, // Expose for assertions
    };

    // Create service with minimal mocks — only collectionProductRepo is needed
    service = new CollectionsService(
      null as any, // collectionRepo
      mockCollectionProductRepo, // collectionProductRepo
      null as any, // productRepo
      null as any, // dataSource
      null as any, // eventEmitter
      null as any, // storageService
    );
  });

  // ═══════════════════════════════════════════════════════════════
  // handleProductDeleted() Tests
  // ═══════════════════════════════════════════════════════════════

  describe('handleProductDeleted()', () => {
    it('should delete collection_products rows matching the product_id', async () => {
      const qb = mockCollectionProductRepo._mockQueryBuilder;
      qb.execute.mockResolvedValue({ affected: 3 });

      await service.handleProductDeleted({ productId: 42 });

      expect(mockCollectionProductRepo.createQueryBuilder).toHaveBeenCalled();
      expect(qb.delete).toHaveBeenCalled();
      expect(qb.where).toHaveBeenCalledWith('product_id = :productId', { productId: 42 });
      expect(qb.execute).toHaveBeenCalled();
    });

    it('should log a warning when rows are affected', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const qb = mockCollectionProductRepo._mockQueryBuilder;
      qb.execute.mockResolvedValue({ affected: 2 });

      await service.handleProductDeleted({ productId: 7 });

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Removed 2 collection_products row(s) for deleted product 7'),
      );

      warnSpy.mockRestore();
    });

    it('should NOT log a warning when no rows are affected', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const qb = mockCollectionProductRepo._mockQueryBuilder;
      qb.execute.mockResolvedValue({ affected: 0 });

      await service.handleProductDeleted({ productId: 999 });

      expect(warnSpy).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });

    it('should catch errors and log them without re-throwing', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const qb = mockCollectionProductRepo._mockQueryBuilder;
      qb.execute.mockRejectedValue(new Error('DB connection lost'));

      // Should NOT throw
      await expect(service.handleProductDeleted({ productId: 5 })).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to cleanup collection_products for product 5'),
      );
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('DB connection lost'),
      );

      errorSpy.mockRestore();
    });
  });
});
