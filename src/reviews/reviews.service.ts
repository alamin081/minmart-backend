import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Review } from './entities/review.entity';
import { CreateReviewDto } from './dto/create-review.dto';
import { ProductsService } from '../products/products.service';

@Injectable()
export class ReviewsService {
  constructor(
    @InjectRepository(Review)
    private readonly reviewRepo: Repository<Review>,
    private readonly productsService: ProductsService,
  ) {}

  async create(userId: number, dto: CreateReviewDto): Promise<Review> {
    // Check for duplicate review
    const existing = await this.reviewRepo.findOne({
      where: { user: { id: userId }, product: { id: dto.product_id } },
    });

    if (existing) {
      throw new ConflictException('You have already reviewed this product');
    }

    const review = this.reviewRepo.create({
      user: { id: userId } as any,
      product: { id: dto.product_id } as any,
      rating: dto.rating,
      comment: dto.comment,
    });

    const saved = await this.reviewRepo.save(review);

    // Update product aggregate rating
    await this.updateProductRating(dto.product_id);

    return saved;
  }

  async findByProduct(productId: number, page = 1, limit = 10) {
    const [data, total] = await this.reviewRepo.findAndCount({
      where: { product: { id: productId } },
      relations: ['user'],
      order: { created_at: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data: data.map((r) => ({
        ...r,
        user: r.user
          ? { id: r.user.id, full_name: r.user.full_name, avatar_url: r.user.avatar_url }
          : null,
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async update(reviewId: number, userId: number, data: { rating?: number; comment?: string }): Promise<Review> {
    const review = await this.reviewRepo.findOne({
      where: { id: reviewId, user: { id: userId } },
      relations: ['product'],
    });

    if (!review) {
      throw new NotFoundException('Review not found');
    }

    if (data.rating) review.rating = data.rating;
    if (data.comment !== undefined) review.comment = data.comment;

    const saved = await this.reviewRepo.save(review);
    await this.updateProductRating(review.product.id);
    return saved;
  }

  async remove(reviewId: number, userId: number, isAdmin = false): Promise<void> {
    const where: any = { id: reviewId };
    if (!isAdmin) {
      where.user = { id: userId };
    }

    const review = await this.reviewRepo.findOne({ where, relations: ['product'] });
    if (!review) {
      throw new NotFoundException('Review not found');
    }

    const productId = review.product.id;
    await this.reviewRepo.remove(review);
    await this.updateProductRating(productId);
  }

  private async updateProductRating(productId: number): Promise<void> {
    const result = await this.reviewRepo
      .createQueryBuilder('review')
      .select('AVG(review.rating)', 'avg')
      .addSelect('COUNT(review.id)', 'count')
      .where('review.product_id = :productId', { productId })
      .getRawOne();

    const avgRating = parseFloat(result.avg) || 0;
    const totalReviews = parseInt(result.count) || 0;

    await this.productsService.updateRating(
      productId,
      Math.round(avgRating * 100) / 100,
      totalReviews,
    );
  }
}
