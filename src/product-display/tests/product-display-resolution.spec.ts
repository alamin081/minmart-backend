import { Test, TestingModule } from '@nestjs/testing';
import { ProductDisplayService } from '../product-display.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { FieldDefinition } from '../entities/field-definition.entity';
import { ProductTypeTemplate } from '../entities/product-type-template.entity';
import { ProductDisplayConfig } from '../entities/product-display-config.entity';
import { ProductCustomAttribute } from '../entities/product-custom-attribute.entity';
import { ProductRelatedProduct } from '../entities/product-related-product.entity';
import { Product } from '../../products/entities/product.entity';

jest.mock('sanitize-html', () => {
  return jest.fn((html) => html);
});

describe('ProductDisplayService - Display Resolution', () => {
  let service: ProductDisplayService;

  const mockProduct = {
    id: 1,
    name: 'Test Product',
    product_type: 'electronics',
    description: 'A great phone',
    brand: { name: 'TechCorp' },
    category: { name: 'Phones' },
    tags: [{ tag: 'new' }],
    variants: [],
    images: [],
  };

  const mockFieldDefs = [
    { field_key: 'description' },
    { field_key: 'brand' },
    { field_key: 'category' },
    { field_key: 'tags' },
  ];

  const mockTemplate = {
    id: 1,
    product_type: 'electronics',
    is_active: true,
    layout_config: {
      sections: [
        {
          key: 'description_section',
          type: 'FIELD_LIST',
          fields: ['description'],
        },
      ],
    },
    card_config: {},
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductDisplayService,
        {
          provide: getRepositoryToken(FieldDefinition),
          useValue: { find: jest.fn().mockResolvedValue(mockFieldDefs) },
        },
        {
          provide: getRepositoryToken(ProductTypeTemplate),
          useValue: {
            findOne: jest.fn().mockResolvedValue(mockTemplate),
          },
        },
        {
          provide: getRepositoryToken(ProductDisplayConfig),
          useValue: {
            findOne: jest.fn().mockResolvedValue(null), // No override
          },
        },
        {
          provide: getRepositoryToken(ProductCustomAttribute),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getRepositoryToken(ProductRelatedProduct),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getRepositoryToken(Product),
          useValue: {
            findOne: jest.fn().mockResolvedValue(mockProduct),
          },
        },
      ],
    }).compile();

    service = module.get<ProductDisplayService>(ProductDisplayService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('resolveDisplay', () => {
    it('public mode should only resolve fields present in layout_config.sections', async () => {
      const result = await service.resolveDisplay(1);
      
      // Since layout_config only has 'description' in fields, only description should be resolved
      expect(result.resolved_values).toHaveProperty('description');
      expect(result.resolved_values.description).toBe('A great phone');
      
      // Even though the product has a brand, category, tags, they shouldn't be in resolved_values 
      // because they are not in the layout section
      expect(result.resolved_values).not.toHaveProperty('brand');
      expect(result.resolved_values).not.toHaveProperty('category');
      expect(result.resolved_values).not.toHaveProperty('tags');
    });

    it('admin mode should resolve all known fields regardless of layout sections', async () => {
      const result = await service.resolveDisplay(1, 'admin');
      
      // In admin mode, it resolves everything so the frontend editor can toggle fields
      // and immediately see their values in the live preview.
      expect(result.resolved_values).toHaveProperty('description');
      expect(result.resolved_values).toHaveProperty('brand');
      expect(result.resolved_values).toHaveProperty('category');
      expect(result.resolved_values).toHaveProperty('tags');
      
      expect(result.resolved_values.brand).toBe('TechCorp');
      expect(result.resolved_values.category).toBe('Phones');
    });
  });
});
