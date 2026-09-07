import { S3ProviderConfig } from './s3-compatible-storage.provider';

/**
 * Default configuration presets for popular S3-compatible providers.
 * These provide sensible defaults — callers override with actual credentials and bucket names.
 */
export type ProviderPresetName = 'MINIO' | 'R2' | 'S3' | 'SPACES';

export const PROVIDER_PRESETS: Record<ProviderPresetName, Partial<S3ProviderConfig>> = {
  MINIO: {
    providerName: 'MINIO',
    region: 'us-east-1',
    forcePathStyle: true,
    // endpoint, bucket, accessKeyId, secretAccessKey must be supplied
  },

  R2: {
    providerName: 'R2',
    region: 'auto',
    forcePathStyle: false,
    // endpoint: https://<account_id>.r2.cloudflarestorage.com
    // bucket, accessKeyId, secretAccessKey must be supplied
  },

  S3: {
    providerName: 'S3',
    region: 'us-east-1',
    forcePathStyle: false,
    // No default endpoint — AWS SDK v3 resolves the correct regional endpoint
    // (e.g. s3.ap-south-1.amazonaws.com) automatically from the region field.
    // Hardcoding 'https://s3.amazonaws.com' caused SigV4 region mismatch errors
    // for buckets outside us-east-1.
  },

  SPACES: {
    providerName: 'SPACES',
    forcePathStyle: false,
    // region: e.g. 'nyc3'
    // endpoint: https://<region>.digitaloceanspaces.com
    // bucket, accessKeyId, secretAccessKey must be supplied
  },
};
