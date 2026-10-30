/**
 * S0.3 — a missing object is a 404, not a 500.
 *
 * Since S0.1 every non-HttpException reaches the client as a generic
 * "Internal server error". Both providers' download() threw a plain
 * Error for a missing object; they now throw NotFoundException.
 */

import { NotFoundException } from '@nestjs/common';
import { Readable } from 'stream';
import { DatabaseStorageProvider } from './database-storage.provider';
import { S3CompatibleStorageProvider } from './s3-compatible-storage.provider';

const mockSend = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn().mockImplementation(() => ({ send: mockSend })),
  PutObjectCommand: jest.fn(),
  GetObjectCommand: jest.fn().mockImplementation((input) => input),
  DeleteObjectCommand: jest.fn(),
  HeadObjectCommand: jest.fn(),
  ListObjectsV2Command: jest.fn(),
}));
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));

async function caught(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('DatabaseStorageProvider.download', () => {
  it('throws NotFoundException (404) for a key with no blob', async () => {
    const provider = new DatabaseStorageProvider({ findOne: jest.fn().mockResolvedValue(null) } as never);

    const err = await caught(provider.download('product/1/missing.jpg'));

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).getStatus()).toBe(404);
    expect((err as NotFoundException).message).toBe('Blob not found: product/1/missing.jpg');
  });

  it('still streams an existing blob unchanged', async () => {
    const provider = new DatabaseStorageProvider({
      findOne: jest.fn().mockResolvedValue({ data: Buffer.from('img') }),
    } as never);

    const stream = await provider.download('product/1/a.jpg');

    expect(stream).toBeInstanceOf(Readable);
  });
});

describe('S3CompatibleStorageProvider.download', () => {
  const provider = new S3CompatibleStorageProvider({
    providerName: 'MINIO',
    endpoint: 'http://localhost:9000',
    region: 'us-east-1',
    bucket: 'test-bucket',
    accessKeyId: 'test',
    secretAccessKey: 'test',
    forcePathStyle: true,
  });

  beforeEach(() => mockSend.mockReset());

  it('throws NotFoundException (404) when the object has no body', async () => {
    mockSend.mockResolvedValueOnce({ Body: undefined });

    const err = await caught(provider.download('product/1/missing.jpg'));

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).getStatus()).toBe(404);
  });

  it('leaves SDK failures alone — they are not reclassified', async () => {
    const sdkError = Object.assign(new Error('socket hang up'), { name: 'TimeoutError' });
    mockSend.mockRejectedValueOnce(sdkError);

    await expect(provider.download('product/1/a.jpg')).rejects.toBe(sdkError);
  });
});
