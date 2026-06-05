# Unit System Migration Workflow

> Complete guide for deploying the product variant unit system.

---

## Prerequisites

- Database backup taken
- All code deployed to staging first
- `DB_SYNCHRONIZE=false` in staging/production

---

## Step 1: Backup Database

```bash
pg_dump -U postgres -d MIN_MART > backup_before_unit_migration.sql
```

## Step 2: Run Migration

```bash
# Using TypeORM CLI
npm run migration:run

# Or in staging/production (auto-runs on startup if migrationsRun=true)
npm run start:prod
```

### What the migration does:

1. Creates `unit_type_enum` PostgreSQL type with 25 unit values
2. Adds `quantity`, `unit`, `compare_at_price` columns to `product_variants`
3. Migrates existing `weight` data → `quantity` with `unit='kg'`
4. Adds `CHECK` constraint: `quantity > 0 OR quantity IS NULL`
5. Creates partial index on `unit` column
6. Adds `variant_unit`, `variant_quantity` snapshot columns to `order_items`

## Step 3: Verify Migration

```bash
npm run migration:verify
```

This will:
- ✅ Count total variants and how many have units assigned
- ⚠️ Flag suspicious assignments (e.g., eggs in kg, liquids in kg)
- 📄 Generate `migration-verification-report.json`

### Example output:
```
📊 Total variants found: 150

📈 STATISTICS:
   Total variants:        150
   Variants with units:    142
   Variants without units: 8
   Suspicious variants:    3

⚠️ SUSPICIOUS VARIANTS FOUND:

1. Farm Fresh Eggs (Variant #45)
   Current: 1 kg
   Reason: Eggs are typically sold by count, not weight
   Fix: Change unit to 'pc', 'dozen', or 'tray'
```

## Step 4: Fix Issues (if any)

### Option A: Automated fix tool
```bash
npm run migration:fix
```
Interactive tool that applies predefined fixes with confirmation.

### Option B: Manual SQL
```sql
-- Fix eggs: kg → dozen
UPDATE product_variants v
SET unit = 'dozen', quantity = quantity
FROM products p
WHERE v.product_id = p.id
  AND p.name ILIKE '%egg%'
  AND v.unit = 'kg';

-- Fix milk: kg → ltr
UPDATE product_variants v
SET unit = 'ltr', quantity = quantity
FROM products p
WHERE v.product_id = p.id
  AND p.name ILIKE '%milk%'
  AND v.unit = 'kg';
```

### Option C: Admin UI
Update individual variants through the admin dashboard.

## Step 5: Re-verify

```bash
npm run migration:verify
```

Should show: `✅ No suspicious variants found. Migration looks good!`

## Step 6: Test API

```bash
# Create product with unit
curl -X POST http://localhost:3000/api/v1/products \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Premium Rice",
    "variants": [
      { "name": "1 KG", "sku": "RICE-1KG", "price": 80, "quantity": 1, "unit": "kg", "compare_at_price": 100 },
      { "name": "5 KG", "sku": "RICE-5KG", "price": 380, "quantity": 5, "unit": "kg", "compare_at_price": 450 }
    ]
  }'

# Verify response includes unit_display
curl http://localhost:3000/api/v1/products/1
```

Expected variant in response:
```json
{
  "id": 1,
  "name": "1 KG",
  "quantity": 1,
  "unit": "kg",
  "unit_display": "1 KG",
  "price": 80,
  "compare_at_price": 100,
  "discount_percent": 20
}
```

---

## Rollback (if needed)

```bash
npm run migration:revert
```

This will:
1. Drop `variant_unit`, `variant_quantity` from `order_items`
2. Drop index on `unit`
3. Drop CHECK constraint
4. Drop `quantity`, `unit`, `compare_at_price` from `product_variants`
5. Drop `unit_type_enum` type

> ⚠️ Data in the new columns will be lost on rollback. The original `weight` column is preserved.

---

## Environment Configuration

| Setting | Development | Staging | Production |
|---------|-------------|---------|------------|
| `DB_SYNCHRONIZE` | `true` | `false` | `false` |
| `migrationsRun` | `false` | `true` | `true` |
| Schema changes | Auto-sync | Migrations | Migrations |

---

## Available Units (25 total)

| Category | Units |
|----------|-------|
| **Weight** | `kg`, `gm`, `mg` |
| **Volume** | `ltr`, `ml` |
| **Count** | `pc`, `dozen`, `pair` |
| **Packaging** | `pack`, `box`, `bag`, `tray`, `carton` |
| **Containers** | `bottle`, `can`, `jar`, `tub` |
| **Small Packaging** | `sachet`, `pouch`, `strip` |
| **Grouping** | `bunch`, `bundle`, `set` |
