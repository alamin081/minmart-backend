/**
 * Rules structure for auto collections.
 * Stored as JSONB in the collections table.
 */
export interface CollectionRules {
  filters?: {
    /** Filter by product tags (e.g., ["organic", "new"]) */
    tags?: string[];
    /** Tag match mode: "any" = OR, "all" = AND */
    tagMatch?: 'any' | 'all';
    /** Filter by category IDs */
    categories?: number[];
    /** Minimum average rating */
    minRating?: number;
    /** Only in-stock products */
    inStock?: boolean;
    /** Products created after this date (ISO string or relative like "30 days") */
    createdAfter?: string;
    /** Only products with active discounts */
    hasDiscount?: boolean;
    /** Minimum sales count */
    minSales?: number;
    /** Only featured products */
    isFeatured?: boolean;
    /** Product status filter */
    status?: string;
  };
  sort?: {
    /** Sort field: "createdAt", "sales", "rating", "price", "name" */
    field: 'createdAt' | 'sales' | 'rating' | 'price' | 'name';
    /** Sort order */
    order: 'ASC' | 'DESC';
  };
  /** Maximum products in the collection */
  limit?: number;
}

export type CollectionType = 'manual' | 'auto';
