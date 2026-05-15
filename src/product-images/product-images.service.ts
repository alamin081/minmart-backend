import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProductImage } from './entities/product-image.entity';
import { Product } from '../products/entities/product.entity';

@Injectable()
export class ProductImagesService {
  constructor(
    @InjectRepository(ProductImage)
    private readonly imageRepository: Repository<ProductImage>,

    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
  ) {
    // 👇 Console log to check storage mode on service initialization
    const storage = process.env.IMAGE_STORAGE;
    const useCloud = storage === 'CLOUD';

    console.log('==============================');
    console.log('IMAGE_STORAGE:', storage);
    console.log('useCloud:', useCloud);
    console.log('==============================');
  }

  // ===============================
  // 1️⃣ Upload Product Image
  // DB first → Cloud later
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

    // 3. Decide storage strategy
    const useCloud = process.env.IMAGE_STORAGE === 'CLOUD';

    let image: ProductImage;

    if (useCloud) {
      // ☁️ CLOUD STORAGE (future)
      const imageUrl = await this.uploadToCloud(file);

      image = this.imageRepository.create({
        product,
        image_url: imageUrl,
        mime_type: file.mimetype,
      });
    } else {
      // 🗄️ DATABASE STORAGE (current)
      image = this.imageRepository.create({
        product,
        image_data: file.buffer, // 🔥 actual image saved in DB
        mime_type: file.mimetype,
      });
    }

    return this.imageRepository.save(image);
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
    // Strip binary data from listing response for performance
    return images.map(({ image_data, ...rest }) => rest);
  }

  // ===============================
  // 2.5️⃣ Find Single Image (with binary for serving)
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
  }

  // ===============================
  // 4️⃣ Delete Image
  // ===============================
  async remove(id: number): Promise<void> {
    const image = await this.imageRepository.findOne({
      where: { id },
    });

    if (!image) {
      throw new NotFoundException('Image not found');
    }

    // Optional: cloud cleanup
    if (image.image_url) {
      await this.deleteFromCloud(image.image_url);
    }

    await this.imageRepository.remove(image);
  }

  // ===============================
  // ☁️ Cloud Upload (Placeholder)
  // ===============================
  private async uploadToCloud(file: Express.Multer.File): Promise<string> {
    return `https://cdn.minmart.com/products/${Date.now()}-${file.originalname}`;
  }

  // ===============================
  // ☁️ Cloud Delete (Optional)
  // ===============================
  private async deleteFromCloud(imageUrl: string): Promise<void> {
    return;
  }
}
