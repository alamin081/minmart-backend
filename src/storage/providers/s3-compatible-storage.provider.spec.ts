import { Readable } from 'stream';
import {
  S3CompatibleStorageProvider,
  S3ProviderConfig,
} from './s3-compatible-storage.provider';

// ─── Mock AWS SDK ────────────────────────────────────────────────
const mockSend = jest.fn();
jest.mock('@aws-sdk/client-s3', () => {
  return {
    S3Client: jest.fn().mockImplementation(() => ({
      send: mockSend,
    })),
    PutObjectCommand: jest.fn().mockImplementation((input) => ({ ...input, _type: 'Put' })),
    GetObjectCommand: jest.fn().mockImplementation((input) => ({ ...input, _type: 'Get' })),
    DeleteObjectCommand: jest.fn().mockImplementation((input) => ({ ...input, _type: 'Delete' })),
    HeadObjectCommand: jest.fn().mockImplementation((input) => ({ ...input, _type: 'Head' })),
    ListObjectsV2Command: jest.fn().mockImplementation((input) => ({ ...input, _type: 'List' })),
  };
});

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn().mockResolvedValue('https://signed-url.example.com/test'),
}));

describe('S3CompatibleStorageProvider', () => {
  let provider: S3CompatibleStorageProvider;

  const testConfig: S3ProviderConfig = {
    providerName: 'MINIO',
    endpoint: 'http://localhost:9000',
    region: 'us-east-1',
    bucket: 'test-bucket',
    accessKeyId: 'minioadmin',
    secretAccessKey: 'minioadmin',
    forcePathStyle: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    provider = new S3CompatibleStorageProvider(testConfig);
  });

  describe('upload', () => {
    it('should upload a buffer and return UploadResult with metadata only', async () => {
      mockSend.mockResolvedValueOnce({});

      const buffer = Buffer.from('test image data');
      const result = await provider.upload('products/1/img.jpg', buffer, 'image/jpeg');

      expect(result).toEqual({
        key: 'products/1/img.jpg',
        url: 'http://localhost:9000/test-bucket/products/1/img.jpg',
        mimeType: 'image/jpeg',
        size: buffer.length,
        provider: 'MINIO',
      });
      expect(mockSend).toHaveBeenCalledTimes(1);
      // Verify no Buffer in result
      expect(result).not.toHaveProperty('data');
      expect(result).not.toHaveProperty('image_data');
    });
  });

  describe('download', () => {
    it('should return a readable stream', async () => {
      const mockBody = Readable.from(Buffer.from('file content'));
      mockSend.mockResolvedValueOnce({ Body: mockBody });

      const stream = await provider.download('products/1/img.jpg');
      expect(stream).toBeDefined();
    });

    it('should throw when body is empty', async () => {
      mockSend.mockResolvedValueOnce({ Body: null });
      await expect(provider.download('missing.jpg')).rejects.toThrow('Empty response body');
    });
  });

  describe('delete', () => {
    it('should send delete command', async () => {
      mockSend.mockResolvedValueOnce({});
      await provider.delete('products/1/img.jpg');
      expect(mockSend).toHaveBeenCalledTimes(1);
    });
  });

  describe('exists', () => {
    it('should return true when object exists', async () => {
      mockSend.mockResolvedValueOnce({});
      const result = await provider.exists('products/1/img.jpg');
      expect(result).toBe(true);
    });

    it('should return false when object does not exist', async () => {
      const notFoundError: any = new Error('NotFound');
      notFoundError.name = 'NotFound';
      mockSend.mockRejectedValueOnce(notFoundError);

      const result = await provider.exists('missing.jpg');
      expect(result).toBe(false);
    });

    it('should rethrow unexpected errors', async () => {
      mockSend.mockRejectedValueOnce(new Error('Network failure'));
      await expect(provider.exists('test.jpg')).rejects.toThrow('Network failure');
    });
  });

  describe('generateUrl', () => {
    it('should generate path-style URL when forcePathStyle is true', () => {
      const url = provider.generateUrl('products/1/img.jpg');
      expect(url).toBe('http://localhost:9000/test-bucket/products/1/img.jpg');
    });

    it('should generate virtual-hosted URL when forcePathStyle is false', () => {
      const vhostProvider = new S3CompatibleStorageProvider({
        ...testConfig,
        endpoint: 'https://s3.amazonaws.com',
        forcePathStyle: false,
      });
      const url = vhostProvider.generateUrl('products/1/img.jpg');
      expect(url).toBe('https://test-bucket.s3.amazonaws.com/products/1/img.jpg');
    });

    it('should use publicBaseUrl when provided', () => {
      const cdnProvider = new S3CompatibleStorageProvider({
        ...testConfig,
        publicBaseUrl: 'https://cdn.minmart.com',
      });
      const url = cdnProvider.generateUrl('products/1/img.jpg');
      expect(url).toBe('https://cdn.minmart.com/products/1/img.jpg');
    });
  });

  describe('generateSignedUrl', () => {
    it('should return a signed URL', async () => {
      const url = await provider.generateSignedUrl('products/1/img.jpg', 3600);
      expect(url).toBe('https://signed-url.example.com/test');
    });
  });

  describe('list', () => {
    it('should list objects with prefix', async () => {
      mockSend.mockResolvedValueOnce({
        Contents: [
          { Key: 'products/1/a.jpg', Size: 100, LastModified: new Date() },
          { Key: 'products/1/b.jpg', Size: 200, LastModified: new Date() },
        ],
        IsTruncated: false,
      });

      const result = await provider.list({ prefix: 'products/1/' });
      expect(result.entries).toHaveLength(2);
      expect(result.isTruncated).toBe(false);
    });
  });

  // ─── AWS S3 Region Fix Tests ──────────────────────────────────────

  describe('Test A: AWS S3 + region ap-south-1 + no endpoint', () => {
    it('should pass region to S3Client and NOT pass an explicit endpoint', () => {
      const { S3Client: MockS3Client } = require('@aws-sdk/client-s3');
      MockS3Client.mockClear();

      const awsConfig: S3ProviderConfig = {
        providerName: 'S3',
        // endpoint intentionally omitted — AWS SDK resolves from region
        region: 'ap-south-1',
        bucket: 'minmart',
        accessKeyId: 'AKIA_TEST',
        secretAccessKey: 'SECRET_TEST',
        forcePathStyle: false,
      };

      new S3CompatibleStorageProvider(awsConfig);

      expect(MockS3Client).toHaveBeenCalledTimes(1);
      const constructorArgs = MockS3Client.mock.calls[0][0];

      // Region MUST be ap-south-1
      expect(constructorArgs.region).toBe('ap-south-1');

      // Endpoint must NOT be present at all
      expect(constructorArgs).not.toHaveProperty('endpoint');

      // forcePathStyle should be false
      expect(constructorArgs.forcePathStyle).toBe(false);
    });
  });

  describe('Test B: AWS S3 + custom endpoint', () => {
    it('should preserve a custom endpoint when explicitly provided', () => {
      const { S3Client: MockS3Client } = require('@aws-sdk/client-s3');
      MockS3Client.mockClear();

      const awsConfig: S3ProviderConfig = {
        providerName: 'S3',
        endpoint: 'https://s3.ap-south-1.amazonaws.com',
        region: 'ap-south-1',
        bucket: 'minmart',
        accessKeyId: 'AKIA_TEST',
        secretAccessKey: 'SECRET_TEST',
        forcePathStyle: false,
      };

      new S3CompatibleStorageProvider(awsConfig);

      const constructorArgs = MockS3Client.mock.calls[0][0];
      expect(constructorArgs.endpoint).toBe('https://s3.ap-south-1.amazonaws.com');
      expect(constructorArgs.region).toBe('ap-south-1');
    });
  });

  describe('Test C: MinIO/R2/Spaces + custom endpoint', () => {
    it('should preserve explicit endpoint for MinIO', () => {
      const { S3Client: MockS3Client } = require('@aws-sdk/client-s3');
      MockS3Client.mockClear();

      const minioConfig: S3ProviderConfig = {
        providerName: 'MINIO',
        endpoint: 'http://localhost:9000',
        region: 'us-east-1',
        bucket: 'minmart-assets',
        accessKeyId: 'minioadmin',
        secretAccessKey: 'minioadmin',
        forcePathStyle: true,
      };

      new S3CompatibleStorageProvider(minioConfig);

      const constructorArgs = MockS3Client.mock.calls[0][0];
      expect(constructorArgs.endpoint).toBe('http://localhost:9000');
      expect(constructorArgs.region).toBe('us-east-1');
      expect(constructorArgs.forcePathStyle).toBe(true);
    });

    it('should preserve explicit endpoint for Cloudflare R2', () => {
      const { S3Client: MockS3Client } = require('@aws-sdk/client-s3');
      MockS3Client.mockClear();

      const r2Config: S3ProviderConfig = {
        providerName: 'R2',
        endpoint: 'https://abc123.r2.cloudflarestorage.com',
        region: 'auto',
        bucket: 'minmart-r2',
        accessKeyId: 'r2key',
        secretAccessKey: 'r2secret',
        forcePathStyle: false,
      };

      new S3CompatibleStorageProvider(r2Config);

      const constructorArgs = MockS3Client.mock.calls[0][0];
      expect(constructorArgs.endpoint).toBe('https://abc123.r2.cloudflarestorage.com');
      expect(constructorArgs.region).toBe('auto');
    });
  });

  describe('Test D: AWS S3 + forcePathStyle false', () => {
    it('should preserve forcePathStyle false for AWS S3', () => {
      const { S3Client: MockS3Client } = require('@aws-sdk/client-s3');
      MockS3Client.mockClear();

      const awsConfig: S3ProviderConfig = {
        providerName: 'S3',
        region: 'ap-south-1',
        bucket: 'minmart',
        accessKeyId: 'AKIA_TEST',
        secretAccessKey: 'SECRET_TEST',
        forcePathStyle: false,
      };

      new S3CompatibleStorageProvider(awsConfig);

      const constructorArgs = MockS3Client.mock.calls[0][0];
      expect(constructorArgs.forcePathStyle).toBe(false);
    });
  });

  describe('generateUrl without explicit endpoint (AWS S3)', () => {
    it('should construct virtual-hosted URL from region when no endpoint provided', () => {
      const awsProvider = new S3CompatibleStorageProvider({
        providerName: 'S3',
        region: 'ap-south-1',
        bucket: 'minmart',
        accessKeyId: 'AKIA_TEST',
        secretAccessKey: 'SECRET_TEST',
        forcePathStyle: false,
      });

      const url = awsProvider.generateUrl('products/1/img.jpg');
      expect(url).toBe('https://minmart.s3.ap-south-1.amazonaws.com/products/1/img.jpg');
    });
  });
});
