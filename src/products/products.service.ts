import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from './entities/product.entity';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductFilterDto } from './dto/product-filter.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
  ) {}

  async create(dto: CreateProductDto): Promise<Product> {
    const product = this.productRepository.create({
      ...dto,
      category: dto.category_id ? { id: dto.category_id } as any : undefined,
    });
    return this.productRepository.save(product);
  }

  async findAll(filters: ProductFilterDto): Promise<PaginatedResult<Product>> {
    const {
      page = 1,
      limit = 20,
      sortBy = 'created_at',
      sortOrder = 'DESC',
      search,
      category_id,
      min_price,
      max_price,
      min_rating,
      in_stock,
      is_featured,
      status,
    } = filters;

    const qb = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.images', 'images')
      .leftJoinAndSelect('product.inventory', 'inventory');

    // Search by name or description
    if (search) {
      qb.andWhere(
        '(product.name ILIKE :search OR product.description ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    // Filter by category
    if (category_id) {
      qb.andWhere('category.id = :category_id', { category_id });
    }

    // Price range
    if (min_price !== undefined) {
      qb.andWhere('product.price >= :min_price', { min_price });
    }
    if (max_price !== undefined) {
      qb.andWhere('product.price <= :max_price', { max_price });
    }

    // Minimum rating
    if (min_rating !== undefined) {
      qb.andWhere('product.average_rating >= :min_rating', { min_rating });
    }

    // Stock availability
    if (in_stock === 'true' || in_stock === '1') {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM inventory inv WHERE inv.product_id = product.id AND inv.stock - inv.reserved_stock > 0)',
      );
    }

    // Featured filter
    if (is_featured === 'true' || is_featured === '1') {
      qb.andWhere('product.is_featured = true');
    }

    // Status filter
    if (status) {
      qb.andWhere('product.status = :status', { status });
    } else {
      // By default, only show active products for non-admin queries
      qb.andWhere('product.status = :status', { status: 'ACTIVE' });
    }

    // Sorting
    const allowedSortFields = ['created_at', 'price', 'name', 'average_rating', 'total_reviews'];
    const safeSortBy = allowedSortFields.includes(sortBy) ? sortBy : 'created_at';
    qb.orderBy(`product.${safeSortBy}`, sortOrder);

    // Pagination
    qb.skip((page - 1) * limit).take(limit);

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: number): Promise<Product> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: ['images', 'inventory', 'category'],
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  async update(id: number, dto: UpdateProductDto): Promise<Product> {
    const product = await this.findOne(id);
    Object.assign(product, dto);
    if (dto.category_id) {
      product.category = { id: dto.category_id } as any;
    }
    return this.productRepository.save(product);
  }

  // Soft delete
  async remove(id: number): Promise<void> {
    const product = await this.findOne(id);
    await this.productRepository.softRemove(product);
  }

  // Hard delete (admin only)
  async hardRemove(id: number): Promise<void> {
    const result = await this.productRepository.delete(id);
    if (result.affected === 0) {
      throw new NotFoundException('Product not found');
    }
  }

  // Restore soft-deleted product
  async restore(id: number): Promise<Product> {
    const result = await this.productRepository.restore(id);
    if (result.affected === 0) {
      throw new NotFoundException('Product not found');
    }
    return this.findOne(id);
  }

  // Update product rating (called by reviews service)
  async updateRating(productId: number, avgRating: number, totalReviews: number): Promise<void> {
    await this.productRepository.update(productId, {
      average_rating: avgRating,
      total_reviews: totalReviews,
    });
  }
}
