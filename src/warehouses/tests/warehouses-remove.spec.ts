import { WarehousesService } from '../warehouses.service';
import { NotFoundException, ConflictException } from '@nestjs/common';

describe('WarehousesService', () => {
  let service: WarehousesService;
  let mockWarehouseRepo: any;
  let mockStockRepo: any;
  let mockBatchRepo: any;

  const mockQb = (count: number) => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(count),
  });

  beforeEach(() => {
    mockWarehouseRepo = {
      findOne: jest.fn(),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockStockRepo = {
      createQueryBuilder: jest.fn(),
    };
    mockBatchRepo = {
      createQueryBuilder: jest.fn(),
    };

    service = new WarehousesService(mockWarehouseRepo, mockStockRepo, mockBatchRepo);
  });

  describe('remove()', () => {
    it('should throw NotFoundException if warehouse does not exist', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if warehouse has non-zero stock', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue({ id: 1, name: 'Main Warehouse' });
      mockStockRepo.createQueryBuilder.mockReturnValue(mockQb(5));
      // batch check should not be reached
      mockBatchRepo.createQueryBuilder.mockReturnValue(mockQb(0));

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      await expect(service.remove(1)).rejects.toThrow(
        'Cannot delete warehouse: products still have non-zero stock',
      );

      // Should NOT have called delete
      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
    });

    it('should throw ConflictException if warehouse has active inventory batches', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue({ id: 1, name: 'Main Warehouse' });
      // Stock check passes (0)
      mockStockRepo.createQueryBuilder.mockReturnValue(mockQb(0));
      // Batch check fails (has active batches)
      mockBatchRepo.createQueryBuilder.mockReturnValue(mockQb(3));

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      await expect(service.remove(1)).rejects.toThrow(
        'Cannot delete warehouse: active inventory batches remain',
      );

      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
    });

    it('should delete warehouse when no stock and no active batches', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue({ id: 1, name: 'Empty Warehouse' });
      mockStockRepo.createQueryBuilder.mockReturnValue(mockQb(0));
      mockBatchRepo.createQueryBuilder.mockReturnValue(mockQb(0));

      await service.remove(1);

      expect(mockWarehouseRepo.delete).toHaveBeenCalledWith(1);
    });
  });
});
