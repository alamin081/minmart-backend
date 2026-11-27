import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ProductImage } from './entities/product-image.entity';
import { Product } from '../products/entities/product.entity';
import { StorageService } from '../storage/storage.service';
import { CACHE_EVENTS } from '../common/events/cache-events';
import { QueuesService } from '../queues/queues.service';

@Injectable()
export class ProductImagesService {
  private readonly logger = new Logger(ProductImagesService.name);

  constructor(
    @InjectRepository(ProductImage)
    private readonly imageRepository: Repository<ProductImage>,

    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,

    private readonly storageService: StorageService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
    @Optional() private readonly queuesService?: QueuesService,
  ) {}

  // ===============================
  // 1️⃣ Upload Product Image
  // Uses StorageService — no direct bytea/Buffer handling
  // ===============================
  async uploadImage(
    productId: number,
    file: Express.Multer.File,
  ): Promise<ProductImage> {
    // 1. Validate product
    const product = await this.productRepository.findOne({
      where: { id: productId },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // 2. Validate file
    if (!file) {
      throw new BadRequestException('Image file is required');
    }

    // 3. Upload via StorageService — returns MediaAsset (metadata only, no Buffer)
    const mediaAsset = await this.storageService.upload(file.buffer, {
      ownerType: 'product',
      ownerId: productId,
      mimeType: file.mimetype,
      originalFilename: file.originalname,
    });

    // 4. Create ProductImage record with MediaAsset reference
    //    image_url is set from MediaAsset for backward compatibility
    const image = this.imageRepository.create({
      product,
      media_asset_id: mediaAsset.id,
      image_url: mediaAsset.url,
      mime_type: file.mimetype,
    });

    const saved = await this.imageRepository.save(image);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });

    // Feature-gated async image post-processing hook (active only when explicitly enabled)
    if (
      this.queuesService?.enabled &&
      process.env.IMAGE_PROCESSING_ENABLED === 'true' &&
      mediaAsset.id
    ) {
      void this.queuesService
        .enqueueImageProcessing({
          mediaAssetId: mediaAsset.id,
          ownerType: 'product',
          ownerId: productId,
          mimeType: file.mimetype,
          jobId: `img-product-${mediaAsset.id}`,
        })
        .catch(() => undefined);
    }

    return saved;
  }

  // ===============================
  // 2️⃣ Get All Images of a Product (metadata only — no binary for performance)
  // ===============================
  async findByProduct(productId: number): Promise<Partial<ProductImage>[]> {
    const images = await this.imageRepository.find({
      where: {
        product: { id: productId },
      },
      order: { sort_order: 'ASC', created_at: 'DESC' },
    });
    return images;
  }

  // ===============================
  // 2.5️⃣ Find Single Image (for redirect to storage URL)
  // ===============================
  async findOne(id: number): Promise<ProductImage | null> {
    return this.imageRepository.findOne({ where: { id } });
  }

  // ===============================
  // 3️⃣ Set Primary Image
  // ===============================
  async setPrimary(id: number): Promise<void> {
    const image = await this.imageRepository.findOne({
      where: { id },
      relations: ['product'],
    });
    if (!image) throw new NotFoundException('Image not found');

    // Reset all images for this product to sort_order > 0
    await this.imageRepository
      .createQueryBuilder()
      .update(ProductImage)
      .set({ sort_order: () => 'sort_order + 1' })
      .where('product_id = :pid', { pid: image.product.id })
      .execute();

    // Set target image as primary (sort_order = 0)
    image.sort_order = 0;
    await this.imageRepository.save(image);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId: image.product.id });
  }

  // ===============================
  // 4️⃣ Delete Image
  // ===============================
  async remove(id: number): Promise<void> {
    const image = await this.imageRepository.findOne({
      where: { id },
      relations: ['product'],
    });

    if (!image) {
      throw new NotFoundException('Image not found');
    }

    // Delete from StorageService if a MediaAsset reference exists
    if (image.media_asset_id) {
      try {
        await this.storageService.delete(image.media_asset_id);
      } catch (error) {
        this.logger.warn(`Failed to delete MediaAsset #${image.media_asset_id}: ${error}`);
      }
    }

    const productId = image.product?.id;
    await this.imageRepository.remove(image);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
  }
}
