jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1234',
}));

// Set ENCRYPTION_KEY before importing anything that uses it
process.env.ENCRYPTION_KEY = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { StorageAdminService } from './storage-admin.service';
import { StorageConfig } from './entities/storage-config.entity';
import { encrypt } from './utils/encryption.util';

describe('StorageAdminService', () => {
  let service: StorageAdminService;
  let mockConfigRepo: any;
  let mockDataSource: any;
  let mockEventEmitter: any;
  let mockConfigService: any;
  let mockDbProvider: any;

  // Simulate queryRunner transaction
  let mockQueryRunner: any;

  beforeEach(() => {
    mockQueryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        createQueryBuilder: jest.fn().mockReturnValue({
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 1 }),
        }),
      },
    };

    mockDataSource = {
      createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
    };

    mockConfigRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((data) => ({ id: 1, ...data })),
      save: jest.fn((entity) => Promise.resolve({ ...entity, id: entity.id || 1 })),
      remove: jest.fn(),
    };

    mockEventEmitter = {
      emit: jest.fn(),
    };

    mockConfigService = {
      getActiveConfig: jest.fn(),
      invalidateCache: jest.fn(),
    };

    mockDbProvider = {
      providerName: 'DATABASE',
      upload: jest.fn().mockResolvedValue({
        key: 'test', url: '/api/v1/storage/file/test',
        mimeType: 'text/plain', size: 10, provider: 'DATABASE',
      }),
      exists: jest.fn().mockResolvedValue(true),
      delete: jest.fn().mockResolvedValue(undefined),
    };

    service = new StorageAdminService(
      mockConfigRepo,
      mockDataSource,
      mockEventEmitter,
      mockConfigService,
      mockDbProvider,
    );
  });

  describe('activate', () => {
    it('should REJECT activation if config is not verified', async () => {
      const unverifiedConfig: Partial<StorageConfig> = {
        id: 1,
        provider: 'MINIO',
        is_verified: false,
        is_active: false,
      };

      mockConfigRepo.findOne.mockResolvedValue(unverifiedConfig);

      await expect(service.activate(1)).rejects.toThrow(BadRequestException);
      await expect(service.activate(1)).rejects.toThrow(
        'Cannot activate an unverified storage config',
      );

      // Verify no transaction was started
      expect(mockQueryRunner.connect).not.toHaveBeenCalled();
    });

    it('should activate a verified config and deactivate all others atomically', async () => {
      // Config #2 is verified, we want to activate it
      const config2: Partial<StorageConfig> = {
        id: 2,
        provider: 'MINIO',
        is_verified: true,
        is_active: false,
      };

      // First call: find config to activate; second call: return updated state
      mockConfigRepo.findOne
        .mockResolvedValueOnce(config2)                // activate() initial lookup
        .mockResolvedValueOnce({ ...config2, is_active: true }); // activate() post-transaction lookup

      const result = await service.activate(2);

      // Verify transaction lifecycle
      expect(mockQueryRunner.connect).toHaveBeenCalledTimes(1);
      expect(mockQueryRunner.startTransaction).toHaveBeenCalledTimes(1);
      expect(mockQueryRunner.commitTransaction).toHaveBeenCalledTimes(1);
      expect(mockQueryRunner.release).toHaveBeenCalledTimes(1);

      // Verify two update queries: (1) deactivate all, (2) activate target
      const qbCalls = mockQueryRunner.manager.createQueryBuilder.mock.results;
      expect(qbCalls.length).toBe(2); // Two createQueryBuilder calls

      // Verify event emission for cache invalidation
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'storage.config_changed',
        { configId: 2 },
      );

      // Verify result has the activated config
      expect(result.is_active).toBe(true);
    });

    it('should throw NotFoundException for non-existent config', async () => {
      mockConfigRepo.findOne.mockResolvedValue(null);
      await expect(service.activate(999)).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    it('should REJECT deletion of an active config', async () => {
      const activeConfig: Partial<StorageConfig> = {
        id: 1,
        provider: 'MINIO',
        is_active: true,
      };

      mockConfigRepo.findOne.mockResolvedValue(activeConfig);
      await expect(service.remove(1)).rejects.toThrow(BadRequestException);
      await expect(service.remove(1)).rejects.toThrow('Cannot delete an active storage config');
    });

    it('should delete an inactive config', async () => {
      const inactiveConfig: Partial<StorageConfig> = {
        id: 1,
        provider: 'MINIO',
        is_active: false,
      };

      mockConfigRepo.findOne.mockResolvedValue(inactiveConfig);
      await service.remove(1);
      expect(mockConfigRepo.remove).toHaveBeenCalledWith(inactiveConfig);
    });
  });

  describe('testConnectivity', () => {
    it('should mark config as verified on successful test (DATABASE provider)', async () => {
      const dbConfig: Partial<StorageConfig> = {
        id: 1,
        provider: 'DATABASE',
        is_verified: false,
      };

      mockConfigRepo.findOne.mockResolvedValue(dbConfig);

      const result = await service.testConnectivity(1);

      expect(result.success).toBe(true);
      expect(mockDbProvider.upload).toHaveBeenCalled();
      expect(mockDbProvider.exists).toHaveBeenCalled();
      expect(mockDbProvider.delete).toHaveBeenCalled();
      // Verify config was saved with is_verified=true
      expect(mockConfigRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ is_verified: true }),
      );
    });
  });
});
