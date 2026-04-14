import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Category } from './entities/category.entity';
import { Product } from '../products/entities/product.entity';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@Injectable()
export class CategoriesService {
  constructor(
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
  ) {}

  // Create category
  create(dto: CreateCategoryDto) {
    const category = this.categoryRepository.create(dto);
    return this.categoryRepository.save(category);
  }

  // Get all categories
  findAll() {
    return this.categoryRepository.find();
  }

  // ✅ Get single category with all products + nested relations
  findOneWithProducts(id: number) {
    return this.categoryRepository.findOne({
      where: { id },
      relations: ['products', 'products.images', 'products.inventory'], // include products + images + inventory
    });
  }

  // Update category
  update(id: number, dto: UpdateCategoryDto) {
    return this.categoryRepository.update(id, dto);
  }

  // Delete category
  remove(id: number) {
    return this.categoryRepository.delete(id);
  }

  // ✅ Get products by category with pagination & optional search
  async getProductsByCategory(
    categoryId: number,
    options: { page: number; limit: number; search?: string },
  ) {
    const { page, limit, search } = options;

    const query = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.images', 'images')
      .leftJoinAndSelect('product.inventory', 'inventory')
      .where('category.id = :categoryId', { categoryId });

    if (search) {
      query.andWhere('product.name ILIKE :search', { search: `%${search}%` });
    }

    query.skip((page - 1) * limit).take(limit);

    const [data, total] = await query.getManyAndCount();

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }
}
