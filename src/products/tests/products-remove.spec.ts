// Mock uuid before imports (uuid v13 is ESM-only, breaks Jest)
jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1234',
}));

import { ProductsService } from '../products.service';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { ProductVariant } from '../entities/product-variant.entity';
import { Product } from '../entities/product.entity';

/**
 * Unit tests for ProductsService — remove() soft-delete with atomic variant deactivation.
 */
describe('ProductsService', () => {
  let service: ProductsService;
  let mockProductRepo: any;
  let mockDataSource: any;
  let mockEventEmitter: any;
  let transactionManager: any;

  beforeEach(() => {
    // Transaction manager mock — captures calls inside dataSource.transaction()
    transactionManager = {
      update: jest.fn().mockResolvedValue({ affected: 3 }),
      softRemove: jest.fn().mockResolvedValue(undefined),
    };

    mockProductRepo = {
      findOne: jest.fn(),
    };

    mockDataSource = {
      transaction: jest.fn().mockImplementation(async (cb) => cb(transactionManager)),
      query: jest.fn().mockResolvedValue([]),
    };

    mockEventEmitter = {
      emit: jest.fn(),
    };

    service = new ProductsService(
      mockProductRepo,       // productRepository
      null as any,           // variantRepository
      null as any,           // attributeRepository
      null as any,           // attributeValueRepository
      null as any,           // variantAttrValueRepository
      null as any,           // tagRepository
      mockDataSource,        // dataSource
      mockEventEmitter,      // eventEmitter
    );
  });

  describe('remove()', () => {
    it('should deactivate all child variants and soft-delete the product atomically', async () => {
      const product = { id: 1, name: 'Test Product', deleted_at: null };
      mockProductRepo.findOne.mockResolvedValue(product);

      await service.remove(1);

      // Verify transaction was used
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);

      // Inside transaction: variants deactivated first
      expect(transactionManager.update).toHaveBeenCalledWith(
        ProductVariant,
        { product: { id: 1 } },
        { is_active: false },
      );

      // Inside transaction: product soft-deleted second
      expect(transactionManager.softRemove).toHaveBeenCalledWith(Product, product);

      // After transaction: event emitted
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'product.deleted',
        { productId: 1 },
      );

      // Verify order: update called before softRemove
      const updateCallOrder = transactionManager.update.mock.invocationCallOrder[0];
      const softRemoveCallOrder = transactionManager.softRemove.mock.invocationCallOrder[0];
      expect(updateCallOrder).toBeLessThan(softRemoveCallOrder);
    });

    it('should throw ConflictException if product is already soft-deleted', async () => {
      const product = { id: 1, name: 'Deleted Product', deleted_at: new Date() };
      mockProductRepo.findOne.mockResolvedValue(product);

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      await expect(service.remove(1)).rejects.toThrow('Product already deleted');

      // No transaction or event should have been called
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if product does not exist', async () => {
      mockProductRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });

    it('should NOT emit event if transaction fails', async () => {
      const product = { id: 1, name: 'Test Product', deleted_at: null };
      mockProductRepo.findOne.mockResolvedValue(product);
      mockDataSource.transaction.mockRejectedValue(new Error('DB failure'));

      await expect(service.remove(1)).rejects.toThrow('DB failure');
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should use withDeleted: true when finding the product', async () => {
      mockProductRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(1)).rejects.toThrow(NotFoundException);

      expect(mockProductRepo.findOne).toHaveBeenCalledWith({
        where: { id: 1 },
        withDeleted: true,
      });
    });
  });
});
