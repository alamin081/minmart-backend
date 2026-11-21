import { Injectable, NotFoundException, BadRequestException, ConflictException, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, DeepPartial } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Product } from './entities/product.entity';
import { ProductVariant } from './entities/product-variant.entity';
import { ProductAttribute } from './entities/product-attribute.entity';
import { ProductAttributeValue } from './entities/product-attribute-value.entity';
import { ProductVariantAttributeValue } from './entities/product-variant-attribute-value.entity';
import { ProductTag } from './entities/product-tag.entity';
import { VALID_PRODUCT_TAGS } from '../common/enums/product-tag.enum';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CreateVariantDto } from './dto/create-variant.dto';
import { UpdateVariantDto } from './dto/update-variant.dto';
import { ProductFilterDto } from './dto/product-filter.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';
import { UnitType } from '../common/enums/unit-type.enum';
import { formatUnit, validateQuantityForUnit } from '../common/utils/unit.utils';
import { formatUnitWithAutoConversion, compareQuantities } from '../common/utils/unit-conversion.utils';
import { hasDiscount, calculateDiscountPercent } from '../common/helpers/pricing.helper';
import { isStaffRole } from '../common/helpers/ownership.helper';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { escapeLike } from '../common/utils/escape-like';
import { stripStaffOnlyFields } from '../common/serialization/staff-only-fields';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';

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
    @InjectRepository(ProductTag)
    private readonly tagRepository: Repository<ProductTag>,
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // PRODUCT CRUD
  // ═══════════════════════════════════════════════════════════════

  /**
   * Create product with explicit variants.
   * Product is master info only — all pricing lives on variants.
   */
  async create(dto: CreateProductDto): Promise<any> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const slug = this.generateSlug(dto.name);

      // 1. Create the product (master container — no price fields)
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
        // Highlights
        product_type: dto.product_type,
        model_name: dto.model_name,
        fragrance: dto.fragrance,
        item_form: dto.item_form,
        key_features: dto.key_features,
        packaging_type: dto.packaging_type,
        material_type_free: dto.material_type_free,
        ingredients: dto.ingredients,
        usage_instruction: dto.usage_instruction,
        is_hypoallergenic: dto.is_hypoallergenic,
        // Specifications
        country_of_origin: dto.country_of_origin,
        shelf_life: dto.shelf_life,
        // Manufacturer
        manufacturer_name: dto.manufacturer_name,
        manufacturer_address: dto.manufacturer_address,
        // Seller & Legal
        seller_name: dto.seller_name,
        seller_address: dto.seller_address,
        seller_license_no: dto.seller_license_no,
        disclaimer: dto.disclaimer,
        customer_care_details: dto.customer_care_details,
        // Bangladesh Compliance
        bsti_approved: dto.bsti_approved,
        halal_certified: dto.halal_certified,
        vat_applicable: dto.vat_applicable,
        made_in_bangladesh: dto.made_in_bangladesh,
      };
      const product = queryRunner.manager.create(Product, productData);
      const savedProduct = await queryRunner.manager.save(Product, product);

      // 2. Handle variants (product may have zero variants)
      if (dto.variants && dto.variants.length > 0) {
        await this.validateVariants(dto.variants);

        for (let i = 0; i < dto.variants.length; i++) {
          const vDto = dto.variants[i];

          // Validate unit-quantity consistency
          this.validateUnitQuantity(vDto);
          this.validateVariantPricing(vDto);

          const variant = queryRunner.manager.create(ProductVariant, {
            product: savedProduct,
            name: vDto.name,
            sku: vDto.sku,
            barcode: vDto.barcode,
            price: vDto.price,
            cost_price: vDto.cost_price,
            weight: vDto.weight,
            quantity: vDto.quantity,
            unit: vDto.unit,
            compare_at_price: vDto.compare_at_price,
            is_active: vDto.is_active ?? true,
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
      }

      this.logger.log(`Product "${dto.name}" created with ${dto.variants?.length || 0} variants`);

      await queryRunner.commitTransaction();
      this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_CREATED, { productId: savedProduct.id });
      return this.findOne(savedProduct.id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * List products. `viewer` is the caller (undefined when anonymous).
   *
   * T0 (ACR-005, audit E6): `include_deleted` (trash view) and `status`
   * are honoured only for staff. Everyone else always gets ACTIVE,
   * not-deleted products, whatever they send.
   */
  async findAll(filters: ProductFilterDto, viewer?: JwtPayload): Promise<PaginatedResult<any>> {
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
      tags,
    } = filters;
    const staff = isStaffRole(viewer?.role);
    const include_deleted = staff && filters.include_deleted === true;
    const status = staff ? filters.status : undefined;

    const qb = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.brand', 'brand')
      .leftJoinAndSelect('product.images', 'images')
      .leftJoinAndSelect('product.inventory', 'inventory')
      .leftJoinAndSelect('product.variants', 'variants')
      .leftJoinAndSelect('product.tags', 'tags');

    // Trash view: show only soft-deleted products
    if (include_deleted) {
      qb.withDeleted().andWhere('product.deleted_at IS NOT NULL');
    }

    // Search by name or description
    if (search) {
      qb.andWhere(
        '(product.name ILIKE :search OR product.description ILIKE :search)',
        { search: `%${escapeLike(search)}%` },
      );
    }

    if (category_id) {
      qb.andWhere('category.id = :category_id', { category_id });
    }

    // Price range — filter on variant prices
    if (min_price !== undefined) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = product.id AND pv.price >= :min_price)',
        { min_price },
      );
    }
    if (max_price !== undefined) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = product.id AND pv.price <= :max_price)',
        { max_price },
      );
    }

    if (min_rating !== undefined) {
      qb.andWhere('product.average_rating >= :min_rating', { min_rating });
    }

    // T0 (ACR-006): stock lives in warehouse_stock (entity WarehouseStock);
    // the legacy `inventory` table is empty
    if (in_stock === 'true' || in_stock === '1') {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM warehouse_stock ws WHERE ws.product_id = product.id AND ws.stock - ws.reserved_stock > 0)',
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

    // Filter by tags (comma-separated)
    if (tags) {
      const tagList = tags.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
      if (tagList.length > 0) {
        qb.andWhere(
          'EXISTS (SELECT 1 FROM product_tags pt WHERE pt.product_id = product.id AND pt.tag IN (:...tagList))',
          { tagList },
        );
      }
    }

    // Sorting — price sorts use minimum variant price
    const allowedSortFields = ['created_at', 'name', 'average_rating', 'total_reviews'];
    if (sortBy === 'price') {
      qb.addSelect(
        '(SELECT MIN(pv.price) FROM product_variants pv WHERE pv.product_id = product.id)',
        'min_variant_price',
      );
      qb.orderBy('min_variant_price', sortOrder, 'NULLS LAST');
    } else {
      const safeSortBy = allowedSortFields.includes(sortBy) ? sortBy : 'created_at';
      qb.orderBy(`product.${safeSortBy}`, sortOrder);
    }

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
      relations: [
        'images',
        'inventory',
        'category',
        'brand',
        'variants',
        'variants.attribute_values',
      ],
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return this.transformProductResponse(product);
  }

  /**
   * GET /products/:id on behalf of the caller (T0, audit E6). Staff see
   * any product that is not deleted (and always bypass public cache);
   * everyone else gets ACTIVE products from the shared public Redis cache
   * (with staff-only fields stripped before caching) or 404 otherwise.
   */
  async findOneForViewer(id: number, viewer?: JwtPayload): Promise<any> {
    const staff = isStaffRole(viewer?.role);
    const load = async () => {
      const product = await this.findOne(id);
      if (!staff && product.status !== 'ACTIVE') {
        throw new NotFoundException('Product not found');
      }
      return staff ? product : stripStaffOnlyFields(product);
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.productDetail(id),
      CACHE_TTLS.PRODUCT_DETAIL,
      load,
      { bypass: staff },
    );
  }

  async update(id: number, dto: UpdateProductDto): Promise<any> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: ['variants'],
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // Update master product fields (no price/sku/weight — those live on variants)
    const updateFields: Partial<Product> = {};
    if (dto.name !== undefined) updateFields.name = dto.name;
    if (dto.description !== undefined) updateFields.description = dto.description;
    if (dto.is_featured !== undefined) updateFields.is_featured = dto.is_featured;
    if (dto.meta_title !== undefined) updateFields.meta_title = dto.meta_title;
    if (dto.meta_description !== undefined) updateFields.meta_description = dto.meta_description;
    if (dto.keywords !== undefined) updateFields.keywords = dto.keywords;
    if (dto.tax_id !== undefined) updateFields.tax_id = dto.tax_id;
    // Highlights
    if (dto.product_type !== undefined) updateFields.product_type = dto.product_type;
    if (dto.model_name !== undefined) updateFields.model_name = dto.model_name;
    if (dto.fragrance !== undefined) updateFields.fragrance = dto.fragrance;
    if (dto.item_form !== undefined) updateFields.item_form = dto.item_form;
    if (dto.key_features !== undefined) updateFields.key_features = dto.key_features;
    if (dto.packaging_type !== undefined) updateFields.packaging_type = dto.packaging_type;
    if (dto.material_type_free !== undefined) updateFields.material_type_free = dto.material_type_free;
    if (dto.ingredients !== undefined) updateFields.ingredients = dto.ingredients;
    if (dto.usage_instruction !== undefined) updateFields.usage_instruction = dto.usage_instruction;
    if (dto.is_hypoallergenic !== undefined) updateFields.is_hypoallergenic = dto.is_hypoallergenic;
    // Specifications
    if (dto.country_of_origin !== undefined) updateFields.country_of_origin = dto.country_of_origin;
    if (dto.shelf_life !== undefined) updateFields.shelf_life = dto.shelf_life;
    // Manufacturer
    if (dto.manufacturer_name !== undefined) updateFields.manufacturer_name = dto.manufacturer_name;
    if (dto.manufacturer_address !== undefined) updateFields.manufacturer_address = dto.manufacturer_address;
    // Seller & Legal
    if (dto.seller_name !== undefined) updateFields.seller_name = dto.seller_name;
    if (dto.seller_address !== undefined) updateFields.seller_address = dto.seller_address;
    if (dto.seller_license_no !== undefined) updateFields.seller_license_no = dto.seller_license_no;
    if (dto.disclaimer !== undefined) updateFields.disclaimer = dto.disclaimer;
    if (dto.customer_care_details !== undefined) updateFields.customer_care_details = dto.customer_care_details;
    // Bangladesh Compliance
    if (dto.bsti_approved !== undefined) updateFields.bsti_approved = dto.bsti_approved;
    if (dto.halal_certified !== undefined) updateFields.halal_certified = dto.halal_certified;
    if (dto.vat_applicable !== undefined) updateFields.vat_applicable = dto.vat_applicable;
    if (dto.made_in_bangladesh !== undefined) updateFields.made_in_bangladesh = dto.made_in_bangladesh;

    if (dto.category_id) {
      (updateFields as any).category = { id: dto.category_id };
    }
    if (dto.brand_id) {
      (updateFields as any).brand = { id: dto.brand_id };
    }

    Object.assign(product, updateFields);
    await this.productRepository.save(product);

    // ─── Variant Synchronization ────────────────────────────────────
    // Only sync if variants array is explicitly provided in the request.
    // If dto.variants is undefined, existing variants are left untouched.
    if (dto.variants !== undefined) {
      await this.syncVariants(product, dto.variants);
    }

    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId: id });
    return this.findOne(id);
  }

  /**
   * Synchronize product variants with the incoming array.
   * - Variants with id → update existing
   * - Variants without id → create new
   * - DB variants missing from incoming → soft-deactivate or hard-delete
   */
  private async syncVariants(
    product: Product,
    incomingVariants: UpdateProductDto['variants'],
  ): Promise<void> {
    const existingVariants = product.variants || [];
    const incomingIds = new Set(
      (incomingVariants || []).filter((v) => v.id).map((v) => v.id),
    );

    // ── 1. Update existing & Create new ─────────────────────────
    for (let i = 0; i < (incomingVariants || []).length; i++) {
      const dto = incomingVariants![i];

      if (dto.id) {
        // ── UPDATE existing variant ──
        const existing = existingVariants.find((v) => v.id === dto.id);
        if (!existing) {
          this.logger.warn(`Variant id=${dto.id} not found for product id=${product.id}, skipping`);
          continue;
        }

        // Apply field updates
        if (dto.name !== undefined) existing.name = dto.name;
        if (dto.sku !== undefined) existing.sku = dto.sku;
        if (dto.price !== undefined) existing.price = dto.price;
        if (dto.cost_price !== undefined) existing.cost_price = dto.cost_price;
        if (dto.weight !== undefined) existing.weight = dto.weight;
        if (dto.quantity !== undefined) existing.quantity = dto.quantity;
        if (dto.unit !== undefined) existing.unit = dto.unit;
        if (dto.compare_at_price !== undefined) existing.compare_at_price = dto.compare_at_price;
        if (dto.barcode !== undefined) existing.barcode = dto.barcode;
        if (dto.is_active !== undefined) existing.is_active = dto.is_active;
        existing.sort_order = i;

        await this.variantRepository.save(existing);
      } else {
        // ── CREATE new variant ──
        const newVariant = this.variantRepository.create({
          product: { id: product.id } as Product,
          name: dto.name,
          sku: dto.sku,
          price: dto.price,
          cost_price: dto.cost_price,
          weight: dto.weight,
          quantity: dto.quantity,
          unit: dto.unit,
          compare_at_price: dto.compare_at_price,
          barcode: dto.barcode,
          is_active: dto.is_active !== false,
          sort_order: i,
        });
        await this.variantRepository.save(newVariant);
      }
    }

    // ── 2. Handle removed variants (in DB but not in incoming) ──
    const removedVariants = existingVariants.filter(
      (v) => !incomingIds.has(v.id),
    );

    for (const variant of removedVariants) {
      const hasHistory = await this.variantHasHistory(variant.id);

      if (hasHistory) {
        // Soft-deactivate: preserve for ERP history
        variant.is_active = false;
        await this.variantRepository.save(variant);
        this.logger.log(
          `Variant id=${variant.id} (SKU: ${variant.sku}) soft-deactivated — has order/inventory history`,
        );
      } else {
        // Safe to hard-delete
        await this.variantRepository.remove(variant);
        this.logger.log(
          `Variant id=${variant.id} (SKU: ${variant.sku}) hard-deleted — no history`,
        );
      }
    }
  }

  /**
   * Check if a variant has any historical references in ERP tables.
   * Returns true if the variant is referenced by orders, purchase orders,
   * inventory, or stock movements — meaning it cannot be safely hard-deleted.
   */
  private async variantHasHistory(variantId: number): Promise<boolean> {
    const checks = [
      `SELECT 1 FROM order_items WHERE variant_id = $1 LIMIT 1`,
      `SELECT 1 FROM purchase_order_items WHERE variant_id = $1 LIMIT 1`,
      // T0 (ACR-006): warehouse_stock, not the empty legacy `inventory` table
      `SELECT 1 FROM warehouse_stock WHERE variant_id = $1 LIMIT 1`,
      `SELECT 1 FROM stock_movements WHERE variant_id = $1 LIMIT 1`,
    ];

    for (const sql of checks) {
      try {
        const result = await this.dataSource.query(sql, [variantId]);
        if (result && result.length > 0) return true;
      } catch {
        // Table may not exist yet — skip safely
      }
    }

    return false;
  }

  // Soft delete (with atomic child variant deactivation)
  async remove(id: number, userId?: number): Promise<void> {
    // Use withDeleted to detect already-deleted products
    const product = await this.productRepository.findOne({
      where: { id },
      withDeleted: true,
    });
    if (!product) throw new NotFoundException('Product not found');
    if (product.deleted_at) throw new ConflictException('Product already deleted');

    // Atomic: deactivate all child variants + soft-delete product
    await this.dataSource.transaction(async (manager) => {
      // 1. Deactivate all child variants
      await manager.update(ProductVariant, { product: { id } }, { is_active: false });

      // 2. Set deleted_by for audit trail
      if (userId) {
        product.deleted_by = userId;
      }

      // 3. Soft-delete the product
      await manager.softRemove(Product, product);
    });

    // Emit after transaction commits — listeners run separate queries
    this.eventEmitter.emit('product.deleted', { productId: id });
  }

  // Hard delete (admin only)
  async hardRemove(id: number): Promise<void> {
    const result = await this.productRepository.delete(id);
    if (result.affected === 0) {
      throw new NotFoundException('Product not found');
    }
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DELETED, { productId: id });
  }

  // Restore soft-deleted product
  async restore(id: number): Promise<any> {
    const result = await this.productRepository.restore(id);
    if (result.affected === 0) {
      throw new NotFoundException('Product not found');
    }
    this.eventEmitter?.emit('product.restored', { productId: id });
    return this.findOne(id);
  }

  // Update product rating (called by reviews service)
  async updateRating(productId: number, avgRating: number, totalReviews: number): Promise<void> {
    await this.productRepository.update(productId, {
      average_rating: avgRating,
      total_reviews: totalReviews,
    });
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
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

    // Validate unit-quantity consistency and pricing
    this.validateUnitQuantity(dto);
    this.validateVariantPricing(dto);

    const sortOrder = (product.variants?.length ?? 0);

    const variant = this.variantRepository.create({
      product,
      name: dto.name,
      sku: dto.sku,
      barcode: dto.barcode,
      price: dto.price,
      cost_price: dto.cost_price,
      weight: dto.weight,
      quantity: dto.quantity,
      unit: dto.unit,
      compare_at_price: dto.compare_at_price,
      is_active: dto.is_active ?? true,
      sort_order: sortOrder,
    });

    const saved = await this.variantRepository.save(variant);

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

    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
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

    // Validate unit-quantity consistency and pricing (merge with existing for full picture)
    const merged = { ...variant, ...dto };
    this.validateUnitQuantity(merged);
    this.validateVariantPricing(merged);



    Object.assign(variant, dto);
    await this.variantRepository.save(variant);

    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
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

    const hasHistory = await this.variantHasHistory(variantId);

    if (hasHistory) {
      // Soft-deactivate: variant is referenced in orders/purchases/stock
      variant.is_active = false;
      await this.variantRepository.save(variant);
      this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
      this.logger.log(
        `Variant id=${variantId} (SKU: ${variant.sku}) deactivated — has order/purchase history`,
      );
      return { message: 'Variant deactivated (has order/purchase history)' };
    }

    // No history — safe to permanently delete
    await this.variantRepository.remove(variant);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
    this.logger.log(
      `Variant id=${variantId} (SKU: ${variant.sku}) hard-deleted — no history`,
    );
    return { message: 'Variant deleted permanently' };
  }

  async findVariantsByProduct(productId: number): Promise<ProductVariant[]> {
    return this.variantRepository.find({
      where: { product: { id: productId } },
      relations: ['attribute_values', 'attribute_values.attribute_value'],
      order: { sort_order: 'ASC' },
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
   * Validates variant array for duplicates
   */
  private async validateVariants(variants: CreateVariantDto[]): Promise<void> {
    const names = variants.map(v => v.name?.toLowerCase()).filter(Boolean);
    const uniqueNames = new Set(names);
    if (names.length !== uniqueNames.size) {
      throw new BadRequestException('Duplicate variant names in request');
    }

    const skus = variants.map(v => v.sku);
    const uniqueSkus = new Set(skus);
    if (skus.length !== uniqueSkus.size) {
      throw new BadRequestException('Duplicate variant SKUs in request');
    }

    for (const sku of skus) {
      const existing = await this.variantRepository.findOne({ where: { sku } });
      if (existing) {
        throw new BadRequestException(`SKU "${sku}" already exists in the system`);
      }
    }
  }

  /**
   * Validates quantity + unit consistency.
   */
  private validateUnitQuantity(data: { quantity?: number; unit?: UnitType }): void {
    const { quantity, unit } = data;
    if (quantity != null && unit != null) {
      const result = validateQuantityForUnit(quantity, unit);
      if (!result.valid) {
        throw new BadRequestException(result.error);
      }
    }
  }

  /**
   * Business logic validation for variant pricing.
   */
  private validateVariantPricing(data: {
    price?: number;
    compare_at_price?: number;
  }): void {
    const { price, compare_at_price } = data;
    if (price == null) return;

    if (compare_at_price != null && compare_at_price < price) {
      throw new BadRequestException(
        `Compare at price (${compare_at_price}) cannot be less than selling price (${price})`,
      );
    }
  }

  /**
   * Transforms raw Product entity into variant-enriched API response.
   * Product is master info only — no default variant or flat pricing fields.
   */
  private transformProductResponse(product: Product): any {
    const variants = product.variants || [];

    // Sort variants by normalized quantity when possible
    const sortedVariants = [...variants].sort((a, b) => {
      if (a.quantity != null && a.unit && b.quantity != null && b.unit) {
        const comparison = compareQuantities(a.quantity, a.unit, b.quantity, b.unit);
        if (comparison !== null) return comparison;
      }
      return (a.sort_order ?? 0) - (b.sort_order ?? 0);
    });

    return {
      id: product.id,
      name: product.name,
      slug: product.slug,
      description: product.description,
      status: product.status,
      is_featured: product.is_featured,
      average_rating: product.average_rating,
      total_reviews: product.total_reviews,
      meta_title: product.meta_title,
      meta_description: product.meta_description,
      keywords: product.keywords,
      // Highlights
      product_type: product.product_type,
      model_name: product.model_name,
      fragrance: product.fragrance,
      item_form: product.item_form,
      key_features: product.key_features,
      packaging_type: product.packaging_type,
      material_type_free: product.material_type_free,
      ingredients: product.ingredients,
      usage_instruction: product.usage_instruction,
      is_hypoallergenic: product.is_hypoallergenic,
      // Specifications
      country_of_origin: product.country_of_origin,
      shelf_life: product.shelf_life,
      // Manufacturer
      manufacturer_name: product.manufacturer_name,
      manufacturer_address: product.manufacturer_address,
      // Seller & Legal
      seller_name: product.seller_name,
      seller_address: product.seller_address,
      seller_license_no: product.seller_license_no,
      disclaimer: product.disclaimer,
      customer_care_details: product.customer_care_details,
      // Bangladesh Compliance
      bsti_approved: product.bsti_approved,
      halal_certified: product.halal_certified,
      vat_applicable: product.vat_applicable,
      made_in_bangladesh: product.made_in_bangladesh,
      created_at: product.created_at,
      updated_at: product.updated_at,
      category: product.category,
      brand: product.brand,
      images: product.images || [],
      inventory: product.inventory,

      // All variants — no default variant concept
      variants: sortedVariants.map(v => this.transformVariantResponse(v)),
    };
  }

  /**
   * Transform a single variant for API response.
   */
  private transformVariantResponse(v: ProductVariant): any {
    const price = Number(v.price);
    const costPrice = v.cost_price ? Number(v.cost_price) : null;
    const compareAtPrice = v.compare_at_price ? Number(v.compare_at_price) : null;
    const quantity = v.quantity ? Number(v.quantity) : null;

    let unitDisplay: string | null = null;
    if (quantity != null && v.unit) {
      unitDisplay = formatUnitWithAutoConversion(quantity, v.unit);
    }

    const discountPercent = calculateDiscountPercent(price, compareAtPrice);

    return {
      id: v.id,
      name: v.name,
      sku: v.sku,
      price,
      cost_price: costPrice,
      weight: v.weight ? Number(v.weight) : null,
      quantity,
      unit: v.unit || null,
      unit_display: unitDisplay,
      compare_at_price: compareAtPrice,
      discount_percent: discountPercent,
      barcode: v.barcode,
      is_active: v.is_active,

      sort_order: v.sort_order,
      attribute_values: v.attribute_values || [],
    };
  }

  private generateSlug(name: string): string {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const suffix = Math.random().toString(36).substring(2, 6);
    return `${base}-${suffix}`;
  }

  // ═══════════════════════════════════════════════════════════════
  // PRODUCT TAGS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Add tags to a product (skips duplicates)
   */
  async addTags(productId: number, tags: string[]): Promise<ProductTag[]> {
    const product = await this.productRepository.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException(`Product ${productId} not found`);

    this.validateTags(tags);

    const newTags: ProductTag[] = [];
    for (const tag of tags) {
      const normalizedTag = tag.toLowerCase().trim();

      // Skip if tag already exists for this product
      const existing = await this.tagRepository.findOne({
        where: { product: { id: productId }, tag: normalizedTag },
      });
      if (existing) continue;

      const productTag = this.tagRepository.create({
        product: { id: productId } as any,
        tag: normalizedTag,
      });
      const saved = await this.tagRepository.save(productTag);
      newTags.push(saved);
    }

    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
    this.logger.log(`Added ${newTags.length} tags to product ${productId}`);
    return this.tagRepository.find({ where: { product: { id: productId } } });
  }

  /**
   * Remove a single tag from a product
   */
  async removeTag(productId: number, tag: string): Promise<void> {
    const normalizedTag = tag.toLowerCase().trim();
    const existing = await this.tagRepository.findOne({
      where: { product: { id: productId }, tag: normalizedTag },
    });

    if (!existing) {
      throw new NotFoundException(`Tag "${tag}" not found on product ${productId}`);
    }

    await this.tagRepository.delete(existing.id);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
    this.logger.log(`Removed tag "${tag}" from product ${productId}`);
  }

  /**
   * Replace all tags on a product (bulk update)
   */
  async replaceTags(productId: number, tags: string[]): Promise<ProductTag[]> {
    const product = await this.productRepository.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException(`Product ${productId} not found`);

    this.validateTags(tags);

    // Delete all existing tags
    await this.tagRepository.delete({ product: { id: productId } });

    // Create new tags
    const normalizedTags = [...new Set(tags.map(t => t.toLowerCase().trim()))];
    const newTags = normalizedTags.map(tag =>
      this.tagRepository.create({
        product: { id: productId } as any,
        tag,
      }),
    );

    const saved = await this.tagRepository.save(newTags);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_UPDATED, { productId });
    this.logger.log(`Replaced tags on product ${productId}: [${normalizedTags.join(', ')}]`);
    return saved;
  }

  /**
   * Get all unique tags across all products
   */
  async getAllUniqueTags(): Promise<{ tag: string; count: number }[]> {
    const load = () =>
      this.tagRepository
        .createQueryBuilder('pt')
        .select('pt.tag', 'tag')
        .addSelect('COUNT(*)::int', 'count')
        .groupBy('pt.tag')
        .orderBy('count', 'DESC')
        .getRawMany();

    if (!this.cache) return load();
    return this.cache.getOrSet(CACHE_KEYS.productUniqueTags(), CACHE_TTLS.TAGS, load);
  }

  /**
   * Get tags for a specific product
   */
  async getProductTags(productId: number): Promise<ProductTag[]> {
    return this.tagRepository.find({
      where: { product: { id: productId } },
      order: { tag: 'ASC' },
    });
  }

  private validateTags(tags: string[]): void {
    const invalid = tags.filter(t => !VALID_PRODUCT_TAGS.includes(t.toLowerCase().trim() as any));
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Invalid tags: [${invalid.join(', ')}]. Valid tags: ${VALID_PRODUCT_TAGS.join(', ')}`,
      );
    }
  }
}

