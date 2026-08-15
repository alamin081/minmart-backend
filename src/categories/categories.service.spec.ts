// Mock uuid before imports (uuid v13 is ESM-only, breaks Jest)
jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1234',
}));

import { CategoriesService } from './categories.service';
import { Category } from './entities/category.entity';

/**
 * Unit tests for CategoriesService — buildTree() and applyProductCounts().
 * These test pure logic methods that don't require database access.
 */
describe('CategoriesService', () => {
  let service: CategoriesService;

  beforeEach(() => {
    // Create service with null repositories (we only test pure methods)
    service = new CategoriesService(
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
    );
  });

  // ═══════════════════════════════════════════════════════════════
  // buildTree() Tests
  // ═══════════════════════════════════════════════════════════════

  describe('buildTree()', () => {
    it('should build a correct 3-level nested tree', () => {
      const categories = createFlatCategories([
        { id: 1, name: 'Fruits', slug: 'fruits', parent_id: null, sort_order: 1, level: 1, path: 'fruits' },
        { id: 2, name: 'Fresh Fruits', slug: 'fresh-fruits', parent_id: 1, sort_order: 1, level: 2, path: 'fruits/fresh-fruits' },
        { id: 3, name: 'Seasonal', slug: 'seasonal', parent_id: 2, sort_order: 1, level: 3, path: 'fruits/fresh-fruits/seasonal' },
        { id: 4, name: 'Vegetables', slug: 'vegetables', parent_id: null, sort_order: 2, level: 1, path: 'vegetables' },
        { id: 5, name: 'Leafy Greens', slug: 'leafy-greens', parent_id: 4, sort_order: 1, level: 2, path: 'vegetables/leafy-greens' },
      ]);

      const tree = service.buildTree(categories);

      // Should have 2 root categories
      expect(tree).toHaveLength(2);

      // First root: Fruits
      expect(tree[0].name).toBe('Fruits');
      expect(tree[0].children).toHaveLength(1);

      // Second level: Fresh Fruits under Fruits
      expect(tree[0].children[0].name).toBe('Fresh Fruits');
      expect(tree[0].children[0].children).toHaveLength(1);

      // Third level: Seasonal under Fresh Fruits
      expect(tree[0].children[0].children[0].name).toBe('Seasonal');
      expect(tree[0].children[0].children[0].children).toHaveLength(0);

      // Second root: Vegetables
      expect(tree[1].name).toBe('Vegetables');
      expect(tree[1].children).toHaveLength(1);
      expect(tree[1].children[0].name).toBe('Leafy Greens');
    });

    it('should handle orphan categories gracefully (push to root)', () => {
      const categories = createFlatCategories([
        { id: 1, name: 'Fruits', slug: 'fruits', parent_id: null, sort_order: 1, level: 1, path: 'fruits' },
        { id: 10, name: 'Orphan', slug: 'orphan', parent_id: 999, sort_order: 1, level: 2, path: 'deleted/orphan' },
      ]);

      const tree = service.buildTree(categories);

      // Should have 2 roots: Fruits + Orphan (orphan goes to root)
      expect(tree).toHaveLength(2);

      const names = tree.map((n: any) => n.name);
      expect(names).toContain('Fruits');
      expect(names).toContain('Orphan');
    });

    it('should return empty array for empty input', () => {
      const tree = service.buildTree([]);
      expect(tree).toEqual([]);
    });

    it('should handle string parent_id vs number id (type coercion)', () => {
      // Simulate TypeORM returning parent_id as string (common with pg driver)
      const categories = [
        createCategoryWithRawParentId(1, 'Root', null, 1),
        createCategoryWithRawParentId(2, 'Child', '1' as any, 2), // string "1" instead of number 1
      ];

      const tree = service.buildTree(categories as Category[]);

      expect(tree).toHaveLength(1);
      expect(tree[0].name).toBe('Root');
      expect(tree[0].children).toHaveLength(1);
      expect(tree[0].children[0].name).toBe('Child');
    });

    it('should sort children by sort_order, then by name', () => {
      const categories = createFlatCategories([
        { id: 1, name: 'Parent', slug: 'parent', parent_id: null, sort_order: 1, level: 1, path: 'parent' },
        { id: 2, name: 'Zebra', slug: 'zebra', parent_id: 1, sort_order: 2, level: 2, path: 'parent/zebra' },
        { id: 3, name: 'Apple', slug: 'apple', parent_id: 1, sort_order: 1, level: 2, path: 'parent/apple' },
        { id: 4, name: 'Banana', slug: 'banana', parent_id: 1, sort_order: 1, level: 2, path: 'parent/banana' },
      ]);

      const tree = service.buildTree(categories);

      expect(tree[0].children).toHaveLength(3);
      // sort_order 1 first (Apple and Banana), then sort_order 2 (Zebra)
      // Among same sort_order, alphabetical: Apple before Banana
      expect(tree[0].children[0].name).toBe('Apple');
      expect(tree[0].children[1].name).toBe('Banana');
      expect(tree[0].children[2].name).toBe('Zebra');
    });

    it('should support rootParentId parameter for subtree extraction', () => {
      const categories = createFlatCategories([
        { id: 2, name: 'Fresh', slug: 'fresh', parent_id: 1, sort_order: 1, level: 2, path: 'fruits/fresh' },
        { id: 3, name: 'Seasonal', slug: 'seasonal', parent_id: 2, sort_order: 1, level: 3, path: 'fruits/fresh/seasonal' },
        { id: 4, name: 'Dried', slug: 'dried', parent_id: 1, sort_order: 2, level: 2, path: 'fruits/dried' },
      ]);

      // Build tree with rootParentId = 1 (Fruits)
      // Fresh and Dried should be roots, Seasonal should be under Fresh
      const tree = service.buildTree(categories, 1);

      expect(tree).toHaveLength(2);
      expect(tree[0].name).toBe('Fresh');
      expect(tree[0].children).toHaveLength(1);
      expect(tree[0].children[0].name).toBe('Seasonal');
      expect(tree[1].name).toBe('Dried');
    });
  });

  // ═══════════════════════════════════════════════════════════════
  // applyProductCounts() Tests
  // ═══════════════════════════════════════════════════════════════

  describe('applyProductCounts()', () => {
    it('should set leaf node productCount to its direct count', () => {
      const tree: any[] = [
        { id: 1, name: 'Leaf', children: [] },
      ];
      const countMap = new Map<number, number>([[1, 15]]);

      service.applyProductCounts(tree, countMap);

      expect(tree[0].productCount).toBe(15);
    });

    it('should set productCount to 0 for categories with no products', () => {
      const tree: any[] = [
        { id: 1, name: 'Empty', children: [] },
      ];
      const countMap = new Map<number, number>();

      service.applyProductCounts(tree, countMap);

      expect(tree[0].productCount).toBe(0);
    });

    it('should calculate parent productCount as own + sum of children', () => {
      const tree: any[] = [
        {
          id: 1,
          name: 'Fruits',
          children: [
            {
              id: 2,
              name: 'Fresh',
              children: [
                { id: 3, name: 'Seasonal', children: [] },
              ],
            },
            { id: 4, name: 'Dried', children: [] },
          ],
        },
      ];

      // Direct counts: Fruits=5, Fresh=10, Seasonal=20, Dried=8
      const countMap = new Map<number, number>([
        [1, 5],
        [2, 10],
        [3, 20],
        [4, 8],
      ]);

      service.applyProductCounts(tree, countMap);

      // Seasonal (leaf): 20
      expect(tree[0].children[0].children[0].productCount).toBe(20);
      // Fresh: own(10) + Seasonal(20) = 30
      expect(tree[0].children[0].productCount).toBe(30);
      // Dried (leaf): 8
      expect(tree[0].children[1].productCount).toBe(8);
      // Fruits: own(5) + Fresh(30) + Dried(8) = 43
      expect(tree[0].productCount).toBe(43);
    });

    it('should handle deeply nested tree correctly', () => {
      const tree: any[] = [
        {
          id: 1,
          name: 'L1',
          children: [
            {
              id: 2,
              name: 'L2',
              children: [
                {
                  id: 3,
                  name: 'L3',
                  children: [
                    { id: 4, name: 'L4', children: [] },
                  ],
                },
              ],
            },
          ],
        },
      ];

      const countMap = new Map<number, number>([
        [1, 1],
        [2, 2],
        [3, 3],
        [4, 4],
      ]);

      service.applyProductCounts(tree, countMap);

      expect(tree[0].children[0].children[0].children[0].productCount).toBe(4);  // L4: 4
      expect(tree[0].children[0].children[0].productCount).toBe(7);  // L3: 3+4
      expect(tree[0].children[0].productCount).toBe(9);  // L2: 2+7
      expect(tree[0].productCount).toBe(10); // L1: 1+9
    });
  });
});

// ═══════════════════════════════════════════════════════════════
// TEST HELPERS
// ═══════════════════════════════════════════════════════════════

interface FlatCategoryInput {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  sort_order: number;
  level: number;
  path: string;
}

/**
 * Creates a flat array of Category-like objects with parent_id as a raw property.
 * Simulates what TypeORM QueryBuilder returns (parent_id exposed on the entity).
 */
function createFlatCategories(inputs: FlatCategoryInput[]): Category[] {
  return inputs.map((input) => {
    const cat = new Category();
    cat.id = input.id;
    cat.name = input.name;
    cat.slug = input.slug;
    cat.sort_order = input.sort_order;
    cat.level = input.level;
    cat.path = input.path;
    cat.is_active = true;
    // Set parent_id as raw property (simulates QueryBuilder behavior)
    (cat as any).parent_id = input.parent_id;
    return cat;
  });
}

/**
 * Creates a single category with a raw parent_id property.
 * Used to test type coercion (string parent_id vs number id).
 */
function createCategoryWithRawParentId(
  id: number,
  name: string,
  parentId: number | string | null,
  sortOrder: number,
): any {
  return {
    id,
    name,
    slug: name.toLowerCase(),
    sort_order: sortOrder,
    level: parentId ? 2 : 1,
    path: name.toLowerCase(),
    is_active: true,
    parent_id: parentId,
    children: undefined,
    parent: undefined,
  };
}
