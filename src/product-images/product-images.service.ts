import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProductImage } from './entities/product-image.entity';
import { CreateProductImageDto } from './dto/create-product-image.dto';
import { Product } from '../products/entities/product.entity';

// @Injectable()
// export class ProductImagesService {
//   constructor(
//     @InjectRepository(ProductImage)
//     private readonly imageRepository: Repository<ProductImage>,

//     @InjectRepository(Product)
//     private readonly productRepository: Repository<Product>,
//   ) {}

//   // 1️⃣ Upload image
//   async create(dto: CreateProductImageDto): Promise<ProductImage> {
//     const product = await this.productRepository.findOne({
//       where: { id: dto.product_id },
//     });

//     if (!product) {
//       throw new NotFoundException('Product not found');
//     }

//     if (dto.storage_type === 'DB' && !dto.image_data) {
//       throw new BadRequestException('Image data required for DB storage');
//     }

//     if (dto.storage_type === 'CLOUD' && !dto.image_url) {
//       throw new BadRequestException('Image URL required for cloud storage');
//     }

//     const image = this.imageRepository.create({
//       ...dto,
//       product,
//     });

//     return this.imageRepository.save(image);
//   }

//   // 2️⃣ Get images by product
//   async findByProduct(productId: number): Promise<ProductImage[]> {
//     return this.imageRepository.find({
//       where: { product_id: productId },
//       order: { created_at: 'DESC' },
//     });
//   }

//   // 3️⃣ Delete image
//   async remove(id: number): Promise<void> {
//     const image = await this.imageRepository.findOne({ where: { id } });

//     if (!image) {
//       throw new NotFoundException('Image not found');
//     }

//     await this.imageRepository.remove(image);
//   }
// }

@Injectable()
export class ProductImagesService {
  constructor(
    @InjectRepository(ProductImage)
    private readonly imageRepository: Repository<ProductImage>,

    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
  ) {}

  // 1️⃣ Upload image (Cloud only)
  async uploadImage(
    productId: number,
    file: Express.Multer.File,
  ): Promise<ProductImage> {
    // 1. Product validation
    const product = await this.productRepository.findOne({
      where: { id: productId },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (!file) {
      throw new BadRequestException('Image file is required');
    }

    // 2. Upload to cloud (example placeholder)
    const uploadedImageUrl = await this.uploadToCloud(file);

    // 3. Save metadata only
    const image = this.imageRepository.create({
      product,
      image_url: uploadedImageUrl,
      mime_type: file.mimetype,
    });

    return this.imageRepository.save(image);
  }

  // 2️⃣ Get images by product
  async findByProduct(productId: number): Promise<ProductImage[]> {
    return this.imageRepository.find({
      where: {
        product: { id: productId },
      },
      order: { created_at: 'DESC' },
    });
  }

  // 3️⃣ Delete image
  async remove(id: number): Promise<void> {
    const image = await this.imageRepository.findOne({
      where: { id },
    });

    if (!image) {
      throw new NotFoundException('Image not found');
    }

    // optional: delete from cloud here

    await this.imageRepository.remove(image);
  }

  // 🔒 Cloud upload abstraction
  private async uploadToCloud(file: Express.Multer.File): Promise<string> {
    // Example (Cloudinary / S3)
    // return cloudinary.upload(file.path).secure_url;

    return `https://cdn.minmart.com/products/${Date.now()}-${file.originalname}`;
  }
}
