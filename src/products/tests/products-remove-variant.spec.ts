// Mock uuid before imports (uuid v13 is ESM-only, breaks Jest)
jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1234',
}));

import { ProductsService } from '../products.service';
import { NotFoundException } from '@nestjs/common';

/**
 * Unit tests for ProductsService — removeVariant() smart deletion.
 * Covers: deactivation when variant has history, hard-delete when it doesn't.
 */
describe('ProductsService', () => {
  let service: ProductsService;
  let mockProductRepo: any;
  let mockVariantRepo: any;
  let mockDataSource: any;

  beforeEach(() => {
    mockProductRepo = {
      findOne: jest.fn(),
    };

    mockVariantRepo = {
      save: jest.fn().mockImplementation((v) => Promise.resolve(v)),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    // Mock dataSource.query for variantHasHistory() checks
    mockDataSource = {
      query: jest.fn().mockResolvedValue([]), // Default: no history
    };

    // Create service with minimal mocks — only repos needed for removeVariant
    service = new ProductsService(
      mockProductRepo,       // productRepository
      mockVariantRepo,       // variantRepository
      null as any,           // attributeRepository
      null as any,           // attributeValueRepository
      null as any,           // variantAttrValueRepository
      null as any,           // tagRepository
      mockDataSource,        // dataSource
      null as any,           // eventEmitter
    );
  });

  // ═══════════════════════════════════════════════════════════════
  // removeVariant() Tests
  // ═══════════════════════════════════════════════════════════════

  describe('removeVariant()', () => {
    const mockVariant = { id: 10, sku: 'VAR-001', is_active: true };
    const mockProduct = {
      id: 1,
      variants: [mockVariant],
    };

    it('should deactivate variant when it has order/purchase history', async () => {
      mockProductRepo.findOne.mockResolvedValue({ ...mockProduct, variants: [{ ...mockVariant }] });

      // Simulate history found: first query (order_items) returns a row
      mockDataSource.query
        .mockResolvedValueOnce([{ '?column?': 1 }]) // order_items → found
        // remaining queries won't be called due to early return

      const result = await service.removeVariant(1, 10);

      expect(result).toEqual({ message: 'Variant deactivated (has order/purchase history)' });
      expect(mockVariantRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 10, is_active: false }),
      );
      expect(mockVariantRepo.remove).not.toHaveBeenCalled();
    });

    it('should hard-delete variant when it has no history', async () => {
      mockProductRepo.findOne.mockResolvedValue({ ...mockProduct, variants: [{ ...mockVariant }] });

      // All history checks return empty → no history
      mockDataSource.query.mockResolvedValue([]);

      const result = await service.removeVariant(1, 10);

      expect(result).toEqual({ message: 'Variant deleted permanently' });
      expect(mockVariantRepo.remove).toHaveBeenCalledWith(
        expect.objectContaining({ id: 10 }),
      );
      expect(mockVariantRepo.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when product does not exist', async () => {
      mockProductRepo.findOne.mockResolvedValue(null);

      await expect(service.removeVariant(999, 10)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException when variant does not exist on product', async () => {
      mockProductRepo.findOne.mockResolvedValue({ id: 1, variants: [] });

      await expect(service.removeVariant(1, 999)).rejects.toThrow(NotFoundException);
    });
  });
});
