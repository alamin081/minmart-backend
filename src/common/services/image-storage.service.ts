import { Injectable, BadRequestException, Logger } from '@nestjs/common';

/**
 * Result of an image storage operation.
 * Consumer receives either image_data (DB mode) or image_url (Cloud mode).
 */
export interface ImageStorageResult {
  image_data: Buffer | null;
  image_url: string | null;
  mime_type: string;
  file_size: number;
  original_filename: string;
}

/**
 * Allowed MIME types for image uploads.
 */
const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
];

/**
 * Maximum file size in bytes (5 MB).
 */
const MAX_FILE_SIZE = 5 * 1024 * 1024;

/**
 * Entity-agnostic image storage service.
 *
 * Encapsulates the dual-mode (DB / Cloud) image storage logic
 * that was previously embedded in ProductImagesService.
 * Reads the global IMAGE_STORAGE env variable exactly like
 * ProductImagesService does — no per-record overrides.
 *
 * Design:
 * - ProductImagesService remains UNTOUCHED in this phase.
 * - In a future refactor, ProductImagesService can optionally
 *   delegate to this service to eliminate its internal duplicate.
 * - Additional pipeline steps (compression, resize, WebP conversion)
 *   can be inserted into processImage() in the future.
 */
@Injectable()
export class ImageStorageService {
  private readonly logger = new Logger(ImageStorageService.name);

  /**
   * Returns the current storage mode from env.
   */
  getStorageMode(): 'DB' | 'CLOUD' {
    return process.env.IMAGE_STORAGE === 'CLOUD' ? 'CLOUD' : 'DB';
  }

  /**
   * Validates and stores an image according to the global IMAGE_STORAGE mode.
   *
   * @param file - Multer file from multipart upload
   * @returns ImageStorageResult with either binary data or cloud URL
   * @throws BadRequestException for invalid/oversized files
   */
  async uploadImage(file: Express.Multer.File): Promise<ImageStorageResult> {
    // 1. Validate file presence
    if (!file || !file.buffer) {
      throw new BadRequestException('Image file is required');
    }

    // 2. Validate MIME type
    if (!ALLOWED_MIME_TYPES.includes(file.mimetype.toLowerCase())) {
      throw new BadRequestException(
        `Invalid image format "${file.mimetype}". Allowed: JPG, JPEG, PNG, WEBP`,
      );
    }

    // 3. Validate file size
    if (file.size > MAX_FILE_SIZE) {
      throw new BadRequestException(
        `Image size ${(file.size / 1024 / 1024).toFixed(1)}MB exceeds maximum allowed size of 5MB`,
      );
    }

    // 4. Future hook: image processing pipeline (compression, resize, etc.)
    const processedBuffer = await this.processImage(file.buffer);

    // 5. Storage decision based on global env
    const useCloud = this.getStorageMode() === 'CLOUD';

    if (useCloud) {
      // ☁️ Cloud Storage
      const imageUrl = await this.uploadToCloud(file);
      this.logger.log(`Image uploaded to cloud: ${file.originalname}`);

      return {
        image_data: null,
        image_url: imageUrl,
        mime_type: file.mimetype,
        file_size: file.size,
        original_filename: file.originalname,
      };
    } else {
      // 🗄️ Database Storage
      this.logger.log(`Image stored in DB: ${file.originalname} (${(file.size / 1024).toFixed(0)}KB)`);

      return {
        image_data: processedBuffer,
        image_url: null,
        mime_type: file.mimetype,
        file_size: file.size,
        original_filename: file.originalname,
      };
    }
  }

  /**
   * Deletes a cloud-stored image if applicable.
   *
   * @param imageUrl - The cloud URL to delete (no-op if null/undefined or DB mode)
   */
  async deleteImage(imageUrl?: string | null): Promise<void> {
    if (imageUrl) {
      await this.deleteFromCloud(imageUrl);
      this.logger.log(`Cloud image deleted: ${imageUrl}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE — Cloud Operations (mirrors ProductImagesService)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Upload to cloud storage provider.
   * Currently a placeholder matching ProductImagesService.uploadToCloud().
   * Replace with actual S3/Cloudinary/etc. integration when ready.
   */
  private async uploadToCloud(file: Express.Multer.File): Promise<string> {
    // Mirrors ProductImagesService line 146 exactly
    return `https://cdn.minmart.com/banners/${Date.now()}-${file.originalname}`;
  }

  /**
   * Delete from cloud storage provider.
   * Placeholder matching ProductImagesService.deleteFromCloud().
   */
  private async deleteFromCloud(_imageUrl: string): Promise<void> {
    // Placeholder — implement actual cloud delete when cloud provider is integrated
    return;
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE — Image Processing Pipeline (future expansion point)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Process image buffer before storage.
   * Currently a pass-through. Future: add compression, resize, WebP conversion.
   */
  private async processImage(buffer: Buffer): Promise<Buffer> {
    // Future pipeline steps:
    // 1. Compression (sharp / imagemin)
    // 2. Resize to max dimensions
    // 3. WebP conversion for web optimization
    // 4. Generate responsive variants (desktop_image, mobile_image)
    return buffer;
  }
}
