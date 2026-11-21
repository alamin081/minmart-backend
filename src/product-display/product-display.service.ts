import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
  Optional,
} from '@nestjs/common';
import { validateCustomFieldValue } from './validators/is-valid-custom-field-value.validator';
import { FieldDataType } from './enums/field-data-type.enum';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';
import { CACHE_EVENTS } from '../common/events/cache-events';

// Entities
import { FieldDefinition } from './entities/field-definition.entity';
import { ProductTypeTemplate } from './entities/product-type-template.entity';
import { ProductDisplayConfig } from './entities/product-display-config.entity';
import { ProductCustomAttribute } from './entities/product-custom-attribute.entity';
import { ProductRelatedProduct } from './entities/product-related-product.entity';
import { Product } from '../products/entities/product.entity';

// DTOs
import {
  UpsertDisplayConfigDto,
  CreateTemplateDto,
  UpdateTemplateDto,
  CreateCustomAttributeDto,
  UpdateCustomAttributeDto,
  ReorderSectionsDto,
  AddRelatedProductDto,
} from './dto';

// Utils
import { normalizeProductType, SENSITIVE_FIELDS } from './utils/normalize-product-type';

// Sanitization
import { sanitizeHtmlFragment } from '../common/security/rich-text.sanitizer';

@Injectable()
export class ProductDisplayService {
  private readonly logger = new Logger(ProductDisplayService.name);

  constructor(
    @InjectRepository(FieldDefinition)
    private readonly fieldDefRepo: Repository<FieldDefinition>,
    @InjectRepository(ProductTypeTemplate)
    private readonly templateRepo: Repository<ProductTypeTemplate>,
    @InjectRepository(ProductDisplayConfig)
    private readonly displayConfigRepo: Repository<ProductDisplayConfig>,
    @InjectRepository(ProductCustomAttribute)
    private readonly customAttrRepo: Repository<ProductCustomAttribute>,
    @InjectRepository(ProductRelatedProduct)
    private readonly relatedRepo: Repository<ProductRelatedProduct>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // FIELD DEFINITIONS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Get all field definitions, optionally filtered by product_type applicability.
   */
  async getFieldDefinitions(productType?: string) {
    const loadAll = () => this.fieldDefRepo.find({ order: { id: 'ASC' } });
    const all = this.cache
      ? await this.cache.getOrSet(
          CACHE_KEYS.productDisplayFields(),
          CACHE_TTLS.PRODUCT_DISPLAY_FIELDS,
          loadAll,
        )
      : await loadAll();

    if (!productType) return all;

    const normalized = normalizeProductType(productType);
    return all.filter((fd) => {
      // Fields with no restriction apply to all types
      if (!fd.applicable_product_types) return true;
      return fd.applicable_product_types.includes(normalized);
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // TEMPLATE CRUD
  // ═══════════════════════════════════════════════════════════════

  async getTemplates() {
    const load = () => this.templateRepo.find({ order: { id: 'ASC' } });
    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.productDisplayTemplates(),
      CACHE_TTLS.PRODUCT_DISPLAY_TEMPLATES,
      load,
    );
  }

  async getTemplateById(id: number) {
    const template = await this.templateRepo.findOne({ where: { id } });
    if (!template) throw new NotFoundException(`Template #${id} not found`);
    return template;
  }

  async createTemplate(dto: CreateTemplateDto) {
    const existing = await this.templateRepo.findOne({ where: { product_type: dto.product_type } });
    if (existing) {
      throw new ConflictException(`Template for product_type "${dto.product_type}" already exists`);
    }
    const template = this.templateRepo.create(dto);
    const saved = await this.templateRepo.save(template);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { scope: 'all' });
    return saved;
  }

  async updateTemplate(id: number, dto: UpdateTemplateDto) {
    const template = await this.getTemplateById(id);
    Object.assign(template, dto);
    const saved = await this.templateRepo.save(template);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { scope: 'all' });
    return saved;
  }

  async deleteTemplate(id: number) {
    const template = await this.getTemplateById(id);

    // Block deletion of 'default' template — it's the global fallback
    if (template.product_type === 'default') {
      throw new BadRequestException('Cannot delete the default template — it is the global fallback');
    }

    // Check if any product_display_configs reference this template
    const inUse = await this.displayConfigRepo.count({ where: { template_id: id } });
    if (inUse > 0) {
      throw new BadRequestException(
        `Cannot delete: ${inUse} product(s) reference this template. Remove their overrides first.`,
      );
    }

    await this.templateRepo.remove(template);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { scope: 'all' });
    return { message: `Template "${template.name}" deleted` };
  }

  // ═══════════════════════════════════════════════════════════════
  // DISPLAY RESOLUTION — The Core 3-Level Logic
  // ═══════════════════════════════════════════════════════════════

  /**
   * Resolve the display configuration for a product.
   *
   * Resolution order:
   *   1. Custom override (is_custom = true) → use as-is
   *   2. Template for product.product_type + partial override merge
   *   3. GLOBAL_DEFAULT_TEMPLATE (product_type = 'default')
   *
   * @param mode  'admin' → resolve ALL field values (for live preview toggles)
   *              undefined → resolve only fields listed in layout sections (public perf)
   */
  async resolveDisplay(productId: number, mode?: string) {
    const isAdminPreview = mode === 'admin';
    const load = async () => {
      const [product, override, customAttrs] = await Promise.all([
        this.productRepo.findOne({
          where: { id: productId },
          relations: ['category', 'brand', 'tags', 'variants', 'variants.attribute_values', 'variants.attribute_values.attribute_value', 'images'],
        }),
        this.displayConfigRepo.findOne({
          where: { product_id: productId },
        }),
        this.customAttrRepo.find({ where: { product_id: productId } }),
      ]);

      if (!product) throw new NotFoundException('Product not found');

      // Level 1: Fully custom override
      if (override?.is_custom) {
        return this.buildRenderPayload(
          product,
          override.layout_config || { sections: [] },
          override.card_config || {},
          customAttrs,
          mode,
        );
      }

      // Level 2 & 3: Template resolution (uses cached templates list when available)
      const normalizedType = normalizeProductType(product.product_type);
      let template: ProductTypeTemplate | null = null;

      if (this.cache && typeof this.templateRepo.find === 'function') {
        const templates = await this.getTemplates();
        template = templates.find((t) => t.product_type === normalizedType && t.is_active) ?? null;
        if (!template) {
          template = templates.find((t) => t.product_type === 'default') ?? null;
          if (normalizedType !== 'default') {
            this.logger.warn(`No template for product_type "${product.product_type}" (normalized: "${normalizedType}"), using default`);
          }
        }
      } else {
        template = await this.templateRepo.findOne({
          where: { product_type: normalizedType, is_active: true },
        });
        if (!template) {
          template = await this.templateRepo.findOne({
            where: { product_type: 'default' },
          });
          if (normalizedType !== 'default') {
            this.logger.warn(`No template for product_type "${product.product_type}" (normalized: "${normalizedType}"), using default`);
          }
        }
      }

      // Should never happen if seed ran, but safety net
      if (!template) {
        this.logger.error('GLOBAL_DEFAULT_TEMPLATE missing! Check migration seed.');
        return this.buildRenderPayload(product, { sections: [] }, {}, [], mode);
      }

      // Merge: override layout_config takes precedence over template
      const layout_config = override?.layout_config ?? template.layout_config;
      const card_config = { ...template.card_config, ...(override?.card_config ?? {}) };

      return this.buildRenderPayload(product, layout_config, card_config, customAttrs, mode);
    };

    if (!this.cache) return load();
    return this.cache.getOrSet(
      CACHE_KEYS.productDisplayResolved(productId),
      CACHE_TTLS.PRODUCT_DISPLAY_RESOLVED,
      load,
      { bypass: isAdminPreview },
    );
  }

  /**
   * Build the final render payload from resolved config + actual product data.
   *
   * Visibility is now derived from layout_config.sections[].fields —
   * a field is visible if and only if it appears in some section's fields array.
   *
   * When mode === 'admin', ALL known field values are resolved regardless of
   * section membership so the frontend editor can toggle fields on/off without
   * a round-trip.
   */
  private async buildRenderPayload(
    product: Product,
    layoutConfig: Record<string, any>,
    cardConfig: Record<string, any>,
    customAttrs: ProductCustomAttribute[],
    mode?: string,
  ) {
    const defaultVariant = product.variants?.[0];
    const customAttrMap = new Map(customAttrs.map((ca) => [ca.field_key, ca]));

    // Load field definitions for label lookup (reuses cached field definitions)
    const fieldDefs = await this.getFieldDefinitions();
    const fieldDefMap = new Map(fieldDefs.map((fd) => [fd.field_key, fd]));

    // ─── Derive visible field keys from layout sections ───────────────
    const rawSections: any[] = layoutConfig?.sections || [];
    const sectionFieldKeys = new Set<string>(
      rawSections
        .filter((s: any) => s.type === 'FIELD_LIST')
        .flatMap((s: any) => s.fields || []),
    );

    // In admin mode, resolve ALL known fields (union of field defs + custom attrs)
    const isAdmin = mode === 'admin';
    let keysToResolve: Set<string>;

    if (isAdmin) {
      keysToResolve = new Set<string>(fieldDefs.map((fd) => fd.field_key));
      // Also include custom attribute keys
      for (const ca of customAttrs) {
        keysToResolve.add(ca.field_key);
      }
    } else {
      // Public/storefront: only resolve fields that are in layout sections
      keysToResolve = new Set(sectionFieldKeys);
      // Also include custom attrs that were explicitly added to the product
      for (const ca of customAttrs) {
        keysToResolve.add(ca.field_key);
      }
    }

    // Build resolved values map
    const resolvedValues: Record<string, any> = {};

    // PRODUCT_CORE field resolution
    const productFieldMap: Record<string, () => any> = {
      category: () => product.category?.name || null,
      brand: () => product.brand?.name || null,
      tags: () => product.tags?.map((t) => t.tag) || [],
      product_type: () => product.product_type,
      model_name: () => product.model_name,
      fragrance: () => product.fragrance,
      item_form: () => product.item_form,
      key_features: () => product.key_features,
      packaging_type: () => product.packaging_type,
      material_type_free: () => product.material_type_free,
      ingredients: () => product.ingredients,
      usage_instruction: () => product.usage_instruction,
      is_hypoallergenic: () => product.is_hypoallergenic,
      country_of_origin: () => product.country_of_origin,
      shelf_life: () => product.shelf_life,
      manufacturer_info: () => {
        if (!product.manufacturer_name && !product.manufacturer_address) return null;
        return {
          'Manufacturer': product.manufacturer_name,
          'Address': product.manufacturer_address,
        };
      },
      seller_info: () => {
        if (!product.seller_name && !product.seller_address) return null;
        return {
          'Seller': product.seller_name,
          'Address': product.seller_address,
          'License No': product.seller_license_no,
        };
      },
      disclaimer: () => product.disclaimer,
      customer_care_details: () => product.customer_care_details,
      bsti_approved: () => product.bsti_approved,
      halal_certified: () => product.halal_certified,
      vat_applicable: () => product.vat_applicable,
      made_in_bangladesh: () => product.made_in_bangladesh,
      average_rating: () => product.average_rating,
      total_reviews: () => product.total_reviews,
      description: () => product.description,
    };

    // VARIANT_CORE field resolution
    const variantFieldMap: Record<string, () => any> = {
      price: () => defaultVariant?.price ?? null,
      compare_at_price: () => defaultVariant?.compare_at_price ?? null,
      quantity_unit: () => {
        if (!defaultVariant?.quantity && !defaultVariant?.unit) return null;
        return `${defaultVariant.quantity || ''} ${defaultVariant.unit || ''}`.trim();
      },
      barcode: () => defaultVariant?.barcode ?? null,
      variant_attributes: () => {
        if (!defaultVariant?.attribute_values?.length) return null;
        const attrs: Record<string, string> = {};
        for (const av of defaultVariant.attribute_values) {
          if (av.attribute_value) {
            const attrName = (av.attribute_value as any)?.attribute?.name || 'Attribute';
            attrs[attrName] = (av.attribute_value as any)?.value || '';
          }
        }
        return Object.keys(attrs).length ? attrs : null;
      },
    };

    // Helper: check if a value is "empty" (null, undefined, empty string, empty array, empty object)
    const isEmpty = (val: any): boolean => {
      if (val === null || val === undefined || val === '') return true;
      if (Array.isArray(val) && val.length === 0) return true;
      if (typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0) return true;
      return false;
    };

    // Resolve field values for all keys in keysToResolve
    for (const fieldKey of keysToResolve) {
      // SENSITIVE_FIELDS enforcement — never resolve these regardless of config
      if ((SENSITIVE_FIELDS as readonly string[]).includes(fieldKey)) continue;

      let value: any = null;

      if (productFieldMap[fieldKey]) {
        value = productFieldMap[fieldKey]();
      } else if (variantFieldMap[fieldKey]) {
        value = variantFieldMap[fieldKey]();
      } else if (customAttrMap.has(fieldKey)) {
        const ca = customAttrMap.get(fieldKey)!;
        value = ca.value;
        // Try JSON parse for KEY_VALUE_LIST and LIST
        if ((ca.data_type === 'KEY_VALUE_LIST' || ca.data_type === 'LIST') && ca.value) {
          try { value = JSON.parse(ca.value); } catch { /* use raw string */ }
        }
      }

      // Only include non-empty values
      if (!isEmpty(value)) {
        resolvedValues[fieldKey] = value;
      }
    }

    // ─── Derive visible_fields from sections (for backward compat in response) ───
    const derivedVisibleFields: Record<string, boolean> = {};
    for (const key of sectionFieldKeys) {
      derivedVisibleFields[key] = true;
    }

    // ─── Section filtering: remove empty sections + add hide_field_label ───
    const filteredSections: any[] = [];

    for (const section of rawSections) {
      if (section.type === 'FIELD_LIST') {
        // Filter section fields to only those with resolved values
        const sectionFields: string[] = section.fields || [];
        const nonEmptyFields = sectionFields.filter((fk: string) => resolvedValues[fk] !== undefined);

        if (nonEmptyFields.length === 0) continue; // Skip entirely empty sections

        const updatedSection = { ...section, fields: nonEmptyFields };

        // Duplicate label detection:
        // If section has exactly 1 visible field AND that field's label matches section title
        if (nonEmptyFields.length === 1) {
          const fieldKey = nonEmptyFields[0];
          // Get label from field_definitions or custom attributes
          const fieldDef = fieldDefMap.get(fieldKey);
          const customAttr = customAttrMap.get(fieldKey);
          const fieldLabel = customAttr?.label || fieldDef?.label || '';

          if (fieldLabel && section.title &&
              fieldLabel.toLowerCase().trim() === section.title.toLowerCase().trim()) {
            updatedSection.hide_field_label = true;
          }
        }

        filteredSections.push(updatedSection);
      } else if (section.type === 'HTML_BLOCK') {
        // Keep if content exists
        if (section.content) {
          filteredSections.push(section);
        }
      } else {
        // RELATED_PRODUCTS and others: always keep
        filteredSections.push(section);
      }
    }

    return {
      product_id: product.id,
      product_name: product.name,
      product_type: product.product_type,
      visible_fields: derivedVisibleFields,
      layout_config: { ...layoutConfig, sections: filteredSections },
      card_config: cardConfig,
      resolved_values: resolvedValues,
      custom_attributes: customAttrs.map((ca) => ({
        id: ca.id,
        field_key: ca.field_key,
        label: ca.label,
        data_type: ca.data_type,
      })),
    };
  }

  // ═══════════════════════════════════════════════════════════════
  // DISPLAY CONFIG CRUD (Per-Product)
  // ═══════════════════════════════════════════════════════════════

  async upsertDisplayConfig(productId: number, dto: UpsertDisplayConfigDto) {
    // Verify product exists
    const product = await this.productRepo.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException('Product not found');

    // Validate SENSITIVE_FIELDS are not in visible_fields
    if (dto.visible_fields) {
      for (const field of SENSITIVE_FIELDS) {
        if (dto.visible_fields[field] === true) {
          throw new BadRequestException(`Field "${field}" cannot be made visible — it contains sensitive data`);
        }
      }
    }

    // Sanitize HTML_BLOCK content in layout_config
    if (dto.layout_config?.sections) {
      dto.layout_config.sections = dto.layout_config.sections.map((section: any) => {
        if (section.type === 'HTML_BLOCK' && section.content) {
          section.content = this.sanitizeHtmlContent(section.content);
        }
        return section;
      });
    }

    let config = await this.displayConfigRepo.findOne({ where: { product_id: productId } });

    if (config) {
      // Update existing
      Object.assign(config, dto);
      const saved = await this.displayConfigRepo.save(config);
      this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { productId, scope: 'product' });
      return saved;
    }

    // Create new
    config = this.displayConfigRepo.create({
      product_id: productId,
      ...dto,
    });
    const saved = await this.displayConfigRepo.save(config);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { productId, scope: 'product' });
    return saved;
  }

  async resetDisplayConfig(productId: number) {
    const config = await this.displayConfigRepo.findOne({ where: { product_id: productId } });
    if (!config) {
      return { message: 'No override exists — product already uses template defaults' };
    }
    await this.displayConfigRepo.remove(config);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { productId, scope: 'product' });
    return { message: 'Display config reset to template defaults' };
  }

  async reorderSections(productId: number, dto: ReorderSectionsDto) {
    let config = await this.displayConfigRepo.findOne({ where: { product_id: productId } });

    if (!config) {
      // Auto-create an override just for the reorder
      const product = await this.productRepo.findOne({ where: { id: productId } });
      if (!product) throw new NotFoundException('Product not found');

      config = this.displayConfigRepo.create({
        product_id: productId,
        is_custom: false,
      });
    }

    // Update section orders in layout_config
    const layoutConfig = config.layout_config || { sections: [] };
    const sections: any[] = layoutConfig.sections || [];

    for (const item of dto.sections) {
      const section = sections.find((s: any) => s.key === item.key);
      if (section) {
        section.order = item.order;
      }
    }

    // Sort by order
    sections.sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));
    layoutConfig.sections = sections;
    config.layout_config = layoutConfig;

    const saved = await this.displayConfigRepo.save(config);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { productId, scope: 'product' });
    return saved;
  }

  // ═══════════════════════════════════════════════════════════════
  // CUSTOM ATTRIBUTES
  // ═══════════════════════════════════════════════════════════════

  async addCustomAttribute(productId: number, dto: CreateCustomAttributeDto) {
    // Verify product exists
    const product = await this.productRepo.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException('Product not found');

    // SENSITIVE_FIELDS blocklist enforcement
    if ((SENSITIVE_FIELDS as readonly string[]).includes(dto.field_key)) {
      throw new BadRequestException(
        `Field key "${dto.field_key}" is blocked — it contains sensitive data and cannot be used as a custom attribute`,
      );
    }

    // Check for duplicate
    const existing = await this.customAttrRepo.findOne({
      where: { product_id: productId, field_key: dto.field_key },
    });
    if (existing) {
      throw new ConflictException(`Custom attribute "${dto.field_key}" already exists on this product`);
    }

    const attr = this.customAttrRepo.create({
      product_id: productId,
      ...dto,
    });
    const saved = await this.customAttrRepo.save(attr);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { productId, scope: 'product' });
    return saved;
  }

  async updateCustomAttribute(productId: number, fieldId: number, dto: UpdateCustomAttributeDto) {
    const attr = await this.customAttrRepo.findOne({
      where: { id: fieldId, product_id: productId },
    });
    if (!attr) throw new NotFoundException('Custom attribute not found');

    // Manual validation for value if it's being updated (Option B)
    if (dto.value !== undefined) {
      const errorMessage = validateCustomFieldValue(attr.data_type as FieldDataType, dto.value);
      if (errorMessage) {
        throw new BadRequestException([errorMessage]); // Wrapped in array to match class-validator format
      }
    }

    Object.assign(attr, dto);
    const saved = await this.customAttrRepo.save(attr);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { productId, scope: 'product' });
    return saved;
  }

  async deleteCustomAttribute(productId: number, fieldId: number) {
    const attr = await this.customAttrRepo.findOne({
      where: { id: fieldId, product_id: productId },
    });
    if (!attr) throw new NotFoundException('Custom attribute not found');

    await this.customAttrRepo.remove(attr);
    this.eventEmitter?.emit(CACHE_EVENTS.PRODUCT_DISPLAY_UPDATED, { productId, scope: 'product' });
    return { message: `Custom attribute "${attr.label}" removed` };
  }

  async getCustomAttributes(productId: number) {
    return this.customAttrRepo.find({
      where: { product_id: productId },
      order: { id: 'ASC' },
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // RELATED PRODUCTS
  // ═══════════════════════════════════════════════════════════════

  async getRelatedProducts(productId: number) {
    return this.relatedRepo.find({
      where: { product_id: productId },
      relations: ['related', 'related.images', 'related.variants', 'related.category'],
      order: { sort_order: 'ASC' },
    });
  }

  async addRelatedProduct(productId: number, dto: AddRelatedProductDto) {
    // Verify source product exists
    const product = await this.productRepo.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException('Product not found');

    // Prevent self-reference
    if (dto.related_id === productId) {
      throw new BadRequestException('A product cannot be related to itself');
    }

    // Verify target product exists
    const relatedProduct = await this.productRepo.findOne({ where: { id: dto.related_id } });
    if (!relatedProduct) throw new NotFoundException(`Related product #${dto.related_id} not found`);

    // Check for duplicate
    const existing = await this.relatedRepo.findOne({
      where: {
        product_id: productId,
        related_id: dto.related_id,
        relation_type: dto.relation_type,
      },
    });
    if (existing) {
      throw new ConflictException('This product relationship already exists');
    }

    const relation = this.relatedRepo.create({
      product_id: productId,
      related_id: dto.related_id,
      relation_type: dto.relation_type,
      sort_order: dto.sort_order ?? 0,
    });
    return this.relatedRepo.save(relation);
  }

  async removeRelatedProduct(productId: number, relatedId: number) {
    const relation = await this.relatedRepo.findOne({
      where: { product_id: productId, related_id: relatedId },
    });
    if (!relation) throw new NotFoundException('Related product link not found');

    await this.relatedRepo.remove(relation);
    return { message: 'Related product removed' };
  }

  // ═══════════════════════════════════════════════════════════════
  // PREVIEW (fully resolved, same as resolveDisplay — separate endpoint for semantics)
  // ═══════════════════════════════════════════════════════════════

  async getPreview(productId: number) {
    return this.resolveDisplay(productId, 'admin');
  }

  // ═══════════════════════════════════════════════════════════════
  // PRIVATE HELPERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Sanitize admin-authored HTML content before persisting.
   * B7b-1: delegates to the shared rich-text sanitizer (one allowlist for
   * every rich-text value; RichTextSubscriber applies it on every write too).
   */
  private sanitizeHtmlContent(html: string): string {
    return sanitizeHtmlFragment(html);
  }
}
