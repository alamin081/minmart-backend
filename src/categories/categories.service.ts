import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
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

  async create(dto: CreateCategoryDto): Promise<Category> {
    // Auto-generate slug if not provided
    if (!dto.slug) {
      dto.slug = dto.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    }

    const category = this.categoryRepository.create({
      ...dto,
      parent: dto.parent_id ? { id: dto.parent_id } as any : undefined,
    });

    return this.categoryRepository.save(category);
  }

  async findAll(): Promise<Category[]> {
    return this.categoryRepository.find({
      relations: ['children', 'parent'],
      order: { sort_order: 'ASC', name: 'ASC' },
    });
  }

  /**
   * Get full category tree (only root categories with nested children)
   */
  async getTree(): Promise<Category[]> {
    const roots = await this.categoryRepository.find({
      where: { parent: IsNull() },
      relations: ['children', 'children.children'],
      order: { sort_order: 'ASC' },
    });
    return roots;
  }

  async findOneWithProducts(id: number): Promise<Category> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: ['products', 'products.images', 'products.inventory', 'children', 'parent'],
    });

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    return category;
  }

  async update(id: number, dto: UpdateCategoryDto): Promise<Category> {
    const category = await this.categoryRepository.findOne({ where: { id } });
    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    if (dto.parent_id) {
      if (dto.parent_id === id) {
        throw new BadRequestException('Category cannot be its own parent');
      }
      category.parent = { id: dto.parent_id } as any;
    }

    Object.assign(category, dto);
    return this.categoryRepository.save(category);
  }

  /**
   * Safe delete — prevent if products exist in this category
   */
  async remove(id: number): Promise<void> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: ['products', 'children'],
    });

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    if (category.products && category.products.length > 0) {
      throw new BadRequestException(
        `Cannot delete category: ${category.products.length} products are assigned to it`,
      );
    }

    if (category.children && category.children.length > 0) {
      throw new BadRequestException(
        `Cannot delete category: it has ${category.children.length} sub-categories`,
      );
    }

    await this.categoryRepository.delete(id);
  }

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
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }
}
