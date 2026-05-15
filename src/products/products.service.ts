import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, DeepPartial } from 'typeorm';
import { Product } from './entities/product.entity';
import { ProductVariant } from './entities/product-variant.entity';
import { ProductAttribute } from './entities/product-attribute.entity';
import { ProductAttributeValue } from './entities/product-attribute-value.entity';
import { ProductVariantAttributeValue } from './entities/product-variant-attribute-value.entity';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CreateVariantDto } from './dto/create-variant.dto';
import { UpdateVariantDto } from './dto/update-variant.dto';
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

  // ═══════════════════════════════════════════════════════════════
  // PRODUCT CRUD
  // ═══════════════════════════════════════════════════════════════

  /**
   * DUAL-MODE CREATE:
   * - Without `variants[]`: Simple product → auto-creates default variant
   * - With `variants[]`: Multi-variant product
   * Fully backward compatible with existing frontend.
   */
  async create(dto: CreateProductDto): Promise<any> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const slug = this.generateSlug(dto.name);

      // 1. Create the product (master container)
      const productData: DeepPartial<Product> = {
        name: dto.name,
        slug,
        description: dto.description,
        category: dto.category_id ? { id: dto.category_id } : undefined,
        brand: dto.brand_id ? { id: dto.brand_id } : undefined,
        tax_id: dto.tax_id,
        is_featured: dto.is_featured,
        meta_title: dto.meta_title,
        meta_description: dto.meta_description,
        keywords: dto.keywords,
        // Legacy fields — will be synced from default variant
        price: dto.price ?? null,
        discount_price: dto.discount_price ?? null,
        sku: dto.sku ?? null,
        weight: dto.weight ?? null,
        cost_price: dto.cost_price ?? null,
      };
      const product = queryRunner.manager.create(Product, productData);
      const savedProduct = await queryRunner.manager.save(Product, product);

      // 2. Handle variants
      if (!dto.variants || dto.variants.length === 0) {
        // LEGACY MODE: Auto-create default variant from product-level fields
        if (!dto.price && dto.price !== 0) {
          throw new BadRequestException('Either provide variants[] or product-level price/sku');
        }
        await this.createDefaultVariant(queryRunner, savedProduct, dto);
        this.logger.log(`Simple product "${dto.name}" created with default variant`);
      } else {
        // VARIANT-FIRST MODE: Create all variants
        await this.validateVariants(dto.variants);
        let hasDefault = false;

        for (let i = 0; i < dto.variants.length; i++) {
          const vDto = dto.variants[i];
          const isDefault = vDto.is_default ?? (i === 0);
          if (isDefault) hasDefault = true;

          const variant = queryRunner.manager.create(ProductVariant, {
            product: savedProduct,
            name: vDto.name,
            sku: vDto.sku,
            barcode: vDto.barcode,
            price: vDto.price,
            discount_price: vDto.discount_price,
            cost_price: vDto.cost_price,
            weight: vDto.weight,
            is_active: vDto.is_active ?? true,
            is_default: isDefault,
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

        // Sync product-level fields from default variant
        const defaultVariant = dto.variants.find((v, i) => v.is_default || i === 0);
        if (defaultVariant) {
          savedProduct.price = defaultVariant.price;
          savedProduct.discount_price = defaultVariant.discount_price ?? null;
          savedProduct.sku = defaultVariant.sku;
          savedProduct.weight = defaultVariant.weight ?? null;
          savedProduct.cost_price = defaultVariant.cost_price ?? null;
          await queryRunner.manager.save(Product, savedProduct);
        }

        this.logger.log(`Multi-variant product "${dto.name}" created with ${dto.variants.length} variants`);
      }

      await queryRunner.commitTransaction();
      return this.findOne(savedProduct.id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async findAll(filters: ProductFilterDto): Promise<PaginatedResult<any>> {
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

    if (category_id) {
      qb.andWhere('category.id = :category_id', { category_id });
    }

    // Price range — filter on variant prices for accuracy
    if (min_price !== undefined) {
      qb.andWhere('product.price >= :min_price', { min_price });
    }
    if (max_price !== undefined) {
      qb.andWhere('product.price <= :max_price', { max_price });
    }

    if (min_rating !== undefined) {
      qb.andWhere('product.average_rating >= :min_rating', { min_rating });
    }

    if (in_stock === 'true' || in_stock === '1') {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM inventory inv WHERE inv.product_id = product.id AND inv.stock - inv.reserved_stock > 0)',
      );
    }

    if (is_featured === 'true' || is_featured === '1') {
      qb.andWhere('product.is_featured = true');
    }

    if (status) {
      qb.andWhere('product.status = :status', { status });
    } else {
      qb.andWhere('product.status = :status', { status: 'ACTIVE' });
    }

    const allowedSortFields = ['created_at', 'price', 'name', 'average_rating', 'total_reviews'];
    const safeSortBy = allowedSortFields.includes(sortBy) ? sortBy : 'created_at';
    qb.orderBy(`product.${safeSortBy}`, sortOrder);

    qb.skip((page - 1) * limit).take(limit);

    const [rawData, total] = await qb.getManyAndCount();

    // Transform to variant-enriched response
    const data = rawData.map((product) => this.transformProductResponse(product));

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: number): Promise<any> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: ['images', 'inventory', 'category', 'brand', 'variants', 'variants.attribute_values'],
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return this.transformProductResponse(product);
  }

  async update(id: number, dto: UpdateProductDto): Promise<any> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: ['variants'],
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // Update master product fields
    const updateFields: Partial<Product> = {};
    if (dto.name !== undefined) updateFields.name = dto.name;
    if (dto.description !== undefined) updateFields.description = dto.description;
    if (dto.is_featured !== undefined) updateFields.is_featured = dto.is_featured;
    if (dto.meta_title !== undefined) updateFields.meta_title = dto.meta_title;
    if (dto.meta_description !== undefined) updateFields.meta_description = dto.meta_description;
    if (dto.keywords !== undefined) updateFields.keywords = dto.keywords;
    if (dto.tax_id !== undefined) updateFields.tax_id = dto.tax_id;

    if (dto.category_id) {
      (updateFields as any).category = { id: dto.category_id };
    }
    if (dto.brand_id) {
      (updateFields as any).brand = { id: dto.brand_id };
    }

    // Legacy field sync — if price/sku/weight passed, also update default variant
    if (dto.price !== undefined || dto.sku !== undefined || dto.weight !== undefined) {
      const defaultVariant = product.variants?.find(v => v.is_default) || product.variants?.[0];
      if (defaultVariant) {
        if (dto.price !== undefined) {
          defaultVariant.price = dto.price;
          updateFields.price = dto.price;
        }
        if (dto.sku !== undefined) {
          defaultVariant.sku = dto.sku;
          updateFields.sku = dto.sku;
        }
        if (dto.weight !== undefined) {
          defaultVariant.weight = dto.weight;
          updateFields.weight = dto.weight;
        }
        if (dto.discount_price !== undefined) {
          defaultVariant.discount_price = dto.discount_price;
          updateFields.discount_price = dto.discount_price;
        }
        if (dto.cost_price !== undefined) {
          defaultVariant.cost_price = dto.cost_price;
          updateFields.cost_price = dto.cost_price;
        }
        await this.variantRepository.save(defaultVariant);
      }
    }

    Object.assign(product, updateFields);
    await this.productRepository.save(product);

    return this.findOne(id);
  }

  // Soft delete
  async remove(id: number): Promise<void> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) throw new NotFoundException('Product not found');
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
  async restore(id: number): Promise<any> {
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

  // ═══════════════════════════════════════════════════════════════
  // VARIANT CRUD
  // ═══════════════════════════════════════════════════════════════

  async addVariant(productId: number, dto: CreateVariantDto): Promise<any> {
    const product = await this.productRepository.findOne({
      where: { id: productId },
      relations: ['variants'],
    });
    if (!product) throw new NotFoundException('Product not found');

    // Validate no duplicate variant name under same product
    const duplicate = product.variants?.find(
      v => v.name?.toLowerCase() === dto.name?.toLowerCase(),
    );
    if (duplicate) {
      throw new BadRequestException(`Variant "${dto.name}" already exists for this product`);
    }

    // Check SKU uniqueness
    const existingSku = await this.variantRepository.findOne({ where: { sku: dto.sku } });
    if (existingSku) {
      throw new BadRequestException(`SKU "${dto.sku}" already exists`);
    }

    const sortOrder = (product.variants?.length ?? 0);
    const isDefault = dto.is_default ?? (sortOrder === 0);

    // If new variant is default, unset others
    if (isDefault && product.variants?.length > 0) {
      await this.variantRepository.update(
        { product: { id: productId } },
        { is_default: false },
      );
    }

    const variant = this.variantRepository.create({
      product,
      name: dto.name,
      sku: dto.sku,
      barcode: dto.barcode,
      price: dto.price,
      discount_price: dto.discount_price,
      cost_price: dto.cost_price,
      weight: dto.weight,
      is_active: dto.is_active ?? true,
      is_default: isDefault,
      sort_order: sortOrder,
    });

    const saved = await this.variantRepository.save(variant);

    // Sync product-level fields if this is the default
    if (isDefault) {
      await this.syncProductFromVariant(productId, saved);
    }

    // Map attribute values
    if (dto.attribute_value_ids?.length) {
      for (const attrValueId of dto.attribute_value_ids) {
        await this.variantAttrValueRepository.save(
          this.variantAttrValueRepository.create({
            variant: saved,
            attribute_value: { id: attrValueId } as any,
          }),
        );
      }
    }

    return this.findOne(productId);
  }

  async updateVariant(productId: number, variantId: number, dto: UpdateVariantDto): Promise<any> {
    const variant = await this.variantRepository.findOne({
      where: { id: variantId, product: { id: productId } },
    });
    if (!variant) throw new NotFoundException('Variant not found');

    // Validate SKU uniqueness if changed
    if (dto.sku && dto.sku !== variant.sku) {
      const existingSku = await this.variantRepository.findOne({ where: { sku: dto.sku } });
      if (existingSku) throw new BadRequestException(`SKU "${dto.sku}" already exists`);
    }

    // Validate name uniqueness within product
    if (dto.name && dto.name !== variant.name) {
      const dupName = await this.variantRepository.findOne({
        where: { product: { id: productId }, name: dto.name },
      });
      if (dupName) throw new BadRequestException(`Variant "${dto.name}" already exists for this product`);
    }

    // If setting as default, unset others
    if (dto.is_default && !variant.is_default) {
      await this.variantRepository.update(
        { product: { id: productId } },
        { is_default: false },
      );
    }

    Object.assign(variant, dto);
    const saved = await this.variantRepository.save(variant);

    // Sync product-level fields if this is the default variant
    if (saved.is_default) {
      await this.syncProductFromVariant(productId, saved);
    }

    return this.findOne(productId);
  }

  async removeVariant(productId: number, variantId: number): Promise<any> {
    const product = await this.productRepository.findOne({
      where: { id: productId },
      relations: ['variants'],
    });
    if (!product) throw new NotFoundException('Product not found');

    const variant = product.variants?.find(v => v.id === variantId);
    if (!variant) throw new NotFoundException('Variant not found');

    // Prevent deleting the last variant
    if (product.variants.length <= 1) {
      throw new BadRequestException('Cannot delete the last variant. Product must have at least 1 variant.');
    }

    const wasDefault = variant.is_default;
    await this.variantRepository.remove(variant);

    // If deleted variant was default, promote next one
    if (wasDefault) {
      const remaining = await this.variantRepository.find({
        where: { product: { id: productId } },
        order: { sort_order: 'ASC' },
      });
      if (remaining.length > 0) {
        remaining[0].is_default = true;
        await this.variantRepository.save(remaining[0]);
        await this.syncProductFromVariant(productId, remaining[0]);
      }
    }

    return this.findOne(productId);
  }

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

  // ═══════════════════════════════════════════════════════════════
  // PRODUCT ATTRIBUTES
  // ═══════════════════════════════════════════════════════════════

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

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Creates a default variant for legacy/simple products (backward compatible)
   */
  private async createDefaultVariant(queryRunner: any, product: Product, dto: CreateProductDto): Promise<ProductVariant> {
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
      name: 'Standard',
      sku: dto.sku || `${product.slug}-default`,
      price: dto.price,
      discount_price: dto.discount_price,
      cost_price: dto.cost_price,
      weight: dto.weight,
      is_active: true,
      is_default: true,
      sort_order: 0,
    });
    const savedVariant = await queryRunner.manager.save(ProductVariant, variant);

    // Sync product-level fields
    product.sku = savedVariant.sku;
    await queryRunner.manager.save(Product, product);

    // Map the default attribute value
    await queryRunner.manager.save(
      queryRunner.manager.create(ProductVariantAttributeValue, {
        variant: savedVariant,
        attribute_value: defaultValue,
      }),
    );

    return savedVariant;
  }

  /**
   * Syncs deprecated product-level fields from the default variant
   */
  private async syncProductFromVariant(productId: number, variant: ProductVariant): Promise<void> {
    await this.productRepository.update(productId, {
      price: variant.price,
      discount_price: variant.discount_price,
      sku: variant.sku,
      weight: variant.weight,
      cost_price: variant.cost_price,
    });
  }

  /**
   * Validates variant array for duplicates
   */
  private async validateVariants(variants: CreateVariantDto[]): Promise<void> {
    // Check duplicate names within the request
    const names = variants.map(v => v.name?.toLowerCase()).filter(Boolean);
    const uniqueNames = new Set(names);
    if (names.length !== uniqueNames.size) {
      throw new BadRequestException('Duplicate variant names in request');
    }

    // Check duplicate SKUs within the request
    const skus = variants.map(v => v.sku);
    const uniqueSkus = new Set(skus);
    if (skus.length !== uniqueSkus.size) {
      throw new BadRequestException('Duplicate variant SKUs in request');
    }

    // Check SKU uniqueness against DB
    for (const sku of skus) {
      const existing = await this.variantRepository.findOne({ where: { sku } });
      if (existing) {
        throw new BadRequestException(`SKU "${sku}" already exists in the system`);
      }
    }
  }

  /**
   * Transforms raw Product entity into variant-enriched API response.
   * Backward compatible: keeps all product-level fields + adds variant structure.
   */
  private transformProductResponse(product: Product): any {
    const variants = product.variants || [];
    const defaultVariant = variants.find(v => v.is_default) || variants[0] || null;
    const otherVariants = variants.filter(v => v !== defaultVariant);

    return {
      // All existing product fields (backward compat)
      ...product,

      // NEW: Structured variant data
      default_variant: defaultVariant
        ? {
            id: defaultVariant.id,
            name: defaultVariant.name,
            sku: defaultVariant.sku,
            price: Number(defaultVariant.price),
            discount_price: defaultVariant.discount_price ? Number(defaultVariant.discount_price) : null,
            cost_price: defaultVariant.cost_price ? Number(defaultVariant.cost_price) : null,
            weight: defaultVariant.weight ? Number(defaultVariant.weight) : null,
            barcode: defaultVariant.barcode,
            is_active: defaultVariant.is_active,
            attribute_values: defaultVariant.attribute_values || [],
          }
        : null,
      variants: variants.map(v => ({
        id: v.id,
        name: v.name,
        sku: v.sku,
        price: Number(v.price),
        discount_price: v.discount_price ? Number(v.discount_price) : null,
        cost_price: v.cost_price ? Number(v.cost_price) : null,
        weight: v.weight ? Number(v.weight) : null,
        barcode: v.barcode,
        is_active: v.is_active,
        is_default: v.is_default,
        sort_order: v.sort_order,
        attribute_values: v.attribute_values || [],
      })),

      // Ensure numeric types for backward compat
      price: product.price ? Number(product.price) : null,
      discount_price: product.discount_price ? Number(product.discount_price) : null,
    };
  }

  private generateSlug(name: string): string {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const suffix = Math.random().toString(36).substring(2, 6);
    return `${base}-${suffix}`;
  }
}
