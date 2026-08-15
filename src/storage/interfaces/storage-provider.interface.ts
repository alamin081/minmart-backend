import { Readable } from 'stream';

/**
 * Result returned by a StorageProvider after a successful upload.
 * Never contains raw binary data — only metadata and a reference key.
 */
export interface UploadResult {
  /** Unique object key within the provider's namespace */
  key: string;

  /** Public or internal URL to access the object */
  url: string;

  /** MIME type of the stored object */
  mimeType: string;

  /** Size in bytes */
  size: number;

  /** Provider identifier (e.g. 'DATABASE', 'S3', 'MINIO', 'R2') */
  provider: string;
}

/**
 * Options for listing objects within a provider.
 */
export interface ListOptions {
  /** Filter by key prefix */
  prefix?: string;

  /** Max number of results */
  maxResults?: number;

  /** Continuation token for pagination */
  continuationToken?: string;
}

/**
 * A single entry from a list operation.
 */
export interface ListEntry {
  key: string;
  size: number;
  lastModified?: Date;
}

/**
 * Result of a list operation.
 */
export interface ListResult {
  entries: ListEntry[];
  nextContinuationToken?: string;
  isTruncated: boolean;
}

/**
 * Contract for any storage backend (database, S3, MinIO, R2, etc.).
 *
 * Implementations MUST NOT expose raw Buffers to callers.
 * The upload() method returns only metadata; download() returns a stream.
 */
export interface StorageProvider {
  /** Identifier for this provider type (e.g. 'DATABASE', 'S3') */
  readonly providerName: string;

  /**
   * Upload binary data to storage.
   * @param key    - unique object key
   * @param data   - raw binary buffer
   * @param mimeType - MIME type
   * @returns metadata only — no Buffer
   */
  upload(key: string, data: Buffer, mimeType: string): Promise<UploadResult>;

  /**
   * Download an object as a readable stream.
   */
  download(key: string): Promise<Readable>;

  /**
   * Permanently delete an object.
   */
  delete(key: string): Promise<void>;

  /**
   * Check whether an object exists.
   */
  exists(key: string): Promise<boolean>;

  /**
   * Generate a public (or internal) URL for the object.
   */
  generateUrl(key: string): string;

  /**
   * Generate a time-limited signed URL for direct access.
   * @param key       - object key
   * @param expiresIn - seconds until expiry (default: 3600)
   */
  generateSignedUrl(key: string, expiresIn?: number): Promise<string>;

  /**
   * List objects, optionally filtered by prefix.
   */
  list(options?: ListOptions): Promise<ListResult>;
}
