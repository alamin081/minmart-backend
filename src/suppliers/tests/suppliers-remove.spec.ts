import { SuppliersService } from '../suppliers.service';
import { NotFoundException, ConflictException } from '@nestjs/common';

describe('SuppliersService', () => {
  let service: SuppliersService;
  let mockSupplierRepo: any;
  let mockPurchaseOrderRepo: any;

  beforeEach(() => {
    mockSupplierRepo = {
      findOne: jest.fn(),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockPurchaseOrderRepo = {
      count: jest.fn(),
    };

    service = new SuppliersService(mockSupplierRepo, mockPurchaseOrderRepo);
  });

  describe('remove()', () => {
    it('should throw NotFoundException if supplier does not exist', async () => {
      mockSupplierRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if supplier has active purchase orders', async () => {
      mockSupplierRepo.findOne.mockResolvedValue({ id: 1, name: 'Test Supplier' });
      mockPurchaseOrderRepo.count.mockResolvedValue(3);

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      await expect(service.remove(1)).rejects.toThrow(
        'Cannot delete supplier: 3 active purchase order(s) exist',
      );

      // Should NOT have called delete
      expect(mockSupplierRepo.delete).not.toHaveBeenCalled();
    });

    it('should delete supplier when no active purchase orders exist', async () => {
      mockSupplierRepo.findOne.mockResolvedValue({ id: 1, name: 'Test Supplier' });
      mockPurchaseOrderRepo.count.mockResolvedValue(0);

      await service.remove(1);

      expect(mockSupplierRepo.delete).toHaveBeenCalledWith(1);
    });

    it('should check purchase orders with correct filter (non-terminal statuses)', async () => {
      mockSupplierRepo.findOne.mockResolvedValue({ id: 5, name: 'Acme Corp' });
      mockPurchaseOrderRepo.count.mockResolvedValue(0);

      await service.remove(5);

      expect(mockPurchaseOrderRepo.count).toHaveBeenCalledWith({
        where: {
          supplier: { id: 5 },
          status: expect.anything(), // Not(In(['CANCELLED', 'RECEIVED']))
        },
      });
    });
  });
});
