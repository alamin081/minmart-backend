import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from '../products/entities/product.entity';
import { Category } from '../categories/entities/category.entity';

@Injectable()
export class SearchService {
  constructor(
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Category)
    private readonly categoryRepo: Repository<Category>,
  ) {}

  async globalSearch(query: string, page = 1, limit = 20) {
    if (!query || query.trim().length === 0) {
      return { products: [], categories: [] };
    }

    const searchTerm = `%${query.trim()}%`;

    // Search products
    const [products, productCount] = await this.productRepo
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.images', 'images')
      .where('product.status = :status', { status: 'ACTIVE' })
      .andWhere(
        '(product.name ILIKE :search OR product.description ILIKE :search OR product.sku ILIKE :search)',
        { search: searchTerm },
      )
      .orderBy('product.average_rating', 'DESC')
      .addOrderBy('product.total_reviews', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    // Search categories
    const categories = await this.categoryRepo
      .createQueryBuilder('category')
      .where('category.is_active = true')
      .andWhere(
        '(category.name ILIKE :search OR category.description ILIKE :search)',
        { search: searchTerm },
      )
      .take(10)
      .getMany();

    return {
      products: {
        data: products,
        meta: {
          total: productCount,
          page,
          limit,
          totalPages: Math.ceil(productCount / limit),
        },
      },
      categories,
    };
  }
}
