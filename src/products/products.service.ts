import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Product } from './entities/product.entity';
import { ProductVariant } from './entities/product-variant.entity';
import { ProductAttribute } from './entities/product-attribute.entity';
import { ProductAttributeValue } from './entities/product-attribute-value.entity';
import { ProductVariantAttributeValue } from './entities/product-variant-attribute-value.entity';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductFilterDto } from './dto/product-filter.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(ProductVariant)
    private readonly variantRepository: Repository<ProductVariant>,
    @InjectRepository(ProductAttribute)
    private readonly attributeRepository: Repository<ProductAttribute>,
    @InjectRepository(ProductAttributeValue)
    private readonly attributeValueRepository: Repository<ProductAttributeValue>,
    @InjectRepository(ProductVariantAttributeValue)
    private readonly variantAttrValueRepository: Repository<ProductVariantAttributeValue>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * DUAL-MODE CREATE:
   * - Without `variants[]`: Simple product → auto-creates default variant
   * - With `variants[]`: Multi-variant product
   * Fully backward compatible with existing frontend.
   */
  async create(dto: CreateProductDto): Promise<Product> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Generate slug
      const slug = this.generateSlug(dto.name);

      // 1. Create the product
      const product = queryRunner.manager.create(Product, {
        name: dto.name,
        slug,
        description: dto.description,
        price: dto.price,
        discount_price: dto.discount_price,
        sku: dto.sku,
        category: dto.category_id ? { id: dto.category_id } as any : undefined,
        brand: (dto as any).brand_id ? { id: (dto as any).brand_id } as any : undefined,
        weight: dto.weight,
        cost_price: (dto as any).cost_price,
        tax_id: (dto as any).tax_id,
        is_featured: dto.is_featured,
        meta_title: (dto as any).meta_title,
        meta_description: (dto as any).meta_description,
        keywords: (dto as any).keywords,
      });
      const savedProduct = await queryRunner.manager.save(Product, product);

      // 2. Check if variants are provided
      const variantsDto = (dto as any).variants;

      if (!variantsDto || variantsDto.length === 0) {
        // SIMPLE MODE: Auto-create default variant
        await this.createDefaultVariant(queryRunner, savedProduct);
        this.logger.log(`Simple product "${dto.name}" created with default variant`);
      } else {
        // MULTI-VARIANT MODE
        for (let i = 0; i < variantsDto.length; i++) {
          const vDto = variantsDto[i];
          const variant = queryRunner.manager.create(ProductVariant, {
            product: savedProduct,
            sku: vDto.sku,
            barcode: vDto.barcode,
            price: vDto.price,
            discount_price: vDto.discount_price,
            cost_price: vDto.cost_price,
            weight: vDto.weight,
            is_default: i === 0, // First variant is default
            sort_order: i,
          });
          const savedVariant = await queryRunner.manager.save(ProductVariant, variant);

          // Map attribute values if provided
          if (vDto.attribute_value_ids?.length) {
            for (const attrValueId of vDto.attribute_value_ids) {
              const mapping = queryRunner.manager.create(ProductVariantAttributeValue, {
                variant: savedVariant,
                attribute_value: { id: attrValueId } as any,
              });
              await queryRunner.manager.save(ProductVariantAttributeValue, mapping);
            }
          }
        }
        this.logger.log(`Multi-variant product "${dto.name}" created with ${variantsDto.length} variants`);
      }

      await queryRunner.commitTransaction();

      // Return full product with relations
      return this.findOne(savedProduct.id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Creates a default variant for simple products (backward compatible)
   */
  private async createDefaultVariant(queryRunner: any, product: Product): Promise<ProductVariant> {
    // Ensure "Default" attribute exists
    let defaultAttr = await this.attributeRepository.findOne({ where: { name: 'default' } });
    if (!defaultAttr) {
      defaultAttr = await queryRunner.manager.save(
        queryRunner.manager.create(ProductAttribute, { name: 'default', display_name: 'Default' }),
      );
    }

    // Ensure "Standard" value exists
    let defaultValue = await this.attributeValueRepository.findOne({
      where: { attribute: { id: defaultAttr!.id }, value: 'Standard' },
    });
    if (!defaultValue) {
      defaultValue = await queryRunner.manager.save(
        queryRunner.manager.create(ProductAttributeValue, {
          attribute: defaultAttr,
          value: 'Standard',
        }),
      );
    }

    // Create default variant mirroring product fields
    const variant = queryRunner.manager.create(ProductVariant, {
      product,
      sku: product.sku,
      price: product.price,
      discount_price: product.discount_price,
      cost_price: product.cost_price,
      weight: product.weight,
      is_default: true,
      sort_order: 0,
    });
    const savedVariant = await queryRunner.manager.save(ProductVariant, variant);

    // Map the default attribute value
    await queryRunner.manager.save(
      queryRunner.manager.create(ProductVariantAttributeValue, {
        variant: savedVariant,
        attribute_value: defaultValue,
      }),
    );

    return savedVariant;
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
      .leftJoinAndSelect('product.brand', 'brand')
      .leftJoinAndSelect('product.images', 'images')
      .leftJoinAndSelect('product.inventory', 'inventory')
      .leftJoinAndSelect('product.variants', 'variants');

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
      relations: ['images', 'inventory', 'category', 'brand', 'variants', 'variants.attribute_values'],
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

  // ─── Product Attributes ────────────────────────────────────────

  async createAttribute(name: string, displayName?: string): Promise<ProductAttribute> {
    return this.attributeRepository.save(
      this.attributeRepository.create({ name, display_name: displayName || name }),
    );
  }

  async findAllAttributes(): Promise<ProductAttribute[]> {
    return this.attributeRepository.find({ relations: ['values'], order: { name: 'ASC' } });
  }

  async createAttributeValue(attributeId: number, value: string): Promise<ProductAttributeValue> {
    return this.attributeValueRepository.save(
      this.attributeValueRepository.create({
        attribute: { id: attributeId } as any,
        value,
      }),
    );
  }

  // ─── Product Variants ──────────────────────────────────────────

  async findVariantsByProduct(productId: number): Promise<ProductVariant[]> {
    return this.variantRepository.find({
      where: { product: { id: productId } },
      relations: ['attribute_values', 'attribute_values.attribute_value'],
      order: { sort_order: 'ASC' },
    });
  }

  async getDefaultVariant(productId: number): Promise<ProductVariant | null> {
    return this.variantRepository.findOne({
      where: { product: { id: productId }, is_default: true },
    });
  }

  // ─── Helpers ───────────────────────────────────────────────────

  private generateSlug(name: string): string {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const suffix = Math.random().toString(36).substring(2, 6);
    return `${base}-${suffix}`;
  }
}
