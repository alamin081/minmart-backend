/**
 * One-time Migration: visible_fields → layout_config.sections
 *
 * Reads all product_type_templates and product_display_configs,
 * ensures every field listed in visible_fields (with value=true)
 * appears in at least one layout_config.section. Uses field-section-map
 * defaults for placement.
 *
 * Usage:
 *   npx ts-node src/product-display/scripts/migrate-visibility-to-sections.ts
 *   npx ts-node src/product-display/scripts/migrate-visibility-to-sections.ts --dry-run
 */

import { Client } from 'pg';
import {
  getDefaultSectionForField,
  DEFAULT_SECTION_FIELDS,
  type SectionKey,
} from '../config/field-section-map';

// ─── Types ───────────────────────────────────────────────────

interface LayoutSection {
  key: string;
  type: string;
  title: string;
  order: number;
  fields?: string[];
  content?: string;
}

interface LayoutConfig {
  sections: LayoutSection[];
}

interface MigrationDiff {
  id: number;
  name: string;
  table: string;
  addedFields: { field: string; section: string }[];
  beforeSectionCount: number;
  afterSectionCount: number;
}

// ─── Default section titles (for creating new sections) ──────

const SECTION_TITLES: Record<string, string> = {
  media: 'Media',
  highlights: 'Product Highlights',
  pricing: 'Pricing',
  description: 'Description',
  specifications: 'Specifications',
  ingredients_usage: 'Ingredients & Usage',
  compliance: 'Compliance & Legal',
  seller: 'Seller & Manufacturer',
  reviews: 'Ratings & Reviews',
  additional: 'Additional Information',
};

// ─── Core migration logic ────────────────────────────────────

function migrateRow(
  visibleFields: Record<string, boolean> | null,
  layoutConfig: LayoutConfig | null,
): { updated: LayoutConfig; addedFields: { field: string; section: string }[] } {
  const sections: LayoutSection[] = layoutConfig?.sections
    ? JSON.parse(JSON.stringify(layoutConfig.sections)) // deep clone
    : [];

  // Collect all fields already present in sections
  const existingFields = new Set<string>();
  for (const section of sections) {
    if (section.type === 'FIELD_LIST' && section.fields) {
      for (const fk of section.fields) {
        existingFields.add(fk);
      }
    }
  }

  // Find fields that are visible but not in any section
  const addedFields: { field: string; section: string }[] = [];
  const fieldsToAdd = new Map<string, string[]>(); // sectionKey → fieldKeys[]

  if (visibleFields && typeof visibleFields === 'object') {
    for (const [fieldKey, isVisible] of Object.entries(visibleFields)) {
      if (isVisible && !existingFields.has(fieldKey)) {
        const sectionKey = getDefaultSectionForField(fieldKey);
        if (!fieldsToAdd.has(sectionKey)) {
          fieldsToAdd.set(sectionKey, []);
        }
        fieldsToAdd.get(sectionKey)!.push(fieldKey);
        addedFields.push({ field: fieldKey, section: sectionKey });
      }
    }
  }

  // Add missing fields to their default sections
  for (const [sectionKey, fieldKeys] of fieldsToAdd.entries()) {
    const existingSection = sections.find(
      (s) => s.key === sectionKey && s.type === 'FIELD_LIST',
    );

    if (existingSection) {
      existingSection.fields = [...(existingSection.fields || []), ...fieldKeys];
    } else {
      // Create new section
      sections.push({
        key: sectionKey,
        type: 'FIELD_LIST',
        title: SECTION_TITLES[sectionKey] || sectionKey,
        order: sections.length,
        fields: fieldKeys,
      });
    }
  }

  return { updated: { sections }, addedFields };
}

// ─── Main ────────────────────────────────────────────────────

async function main() {
  const isDryRun = process.argv.includes('--dry-run');

  console.log('');
  console.log('═══════════════════════════════════════════════════════════');
  console.log('  Migration: visible_fields → layout_config.sections');
  console.log(`  Mode: ${isDryRun ? '🔍 DRY RUN (no DB changes)' : '⚡ LIVE (will update DB)'}`);
  console.log('═══════════════════════════════════════════════════════════');
  console.log('');

  const client = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || 'alamin',
    database: process.env.DB_DATABASE || 'MIN_MART',
  });

  await client.connect();
  console.log('✓ Connected to database\n');

  const diffs: MigrationDiff[] = [];
  let templatesUpdated = 0;
  let configsUpdated = 0;
  let totalFieldsAdded = 0;

  try {
    // ─── 1. Migrate product_type_templates ──────────────────

    console.log('── Product Type Templates ─────────────────────────');

    const templatesRes = await client.query(
      `SELECT id, name, product_type, visible_fields, layout_config
       FROM product_type_templates ORDER BY id`,
    );

    for (const row of templatesRes.rows) {
      const visibleFields = row.visible_fields || {};
      const layoutConfig = row.layout_config || { sections: [] };

      const { updated, addedFields } = migrateRow(visibleFields, layoutConfig);

      if (addedFields.length > 0) {
        const diff: MigrationDiff = {
          id: row.id,
          name: `${row.name} (${row.product_type})`,
          table: 'product_type_templates',
          addedFields,
          beforeSectionCount: (layoutConfig.sections || []).length,
          afterSectionCount: updated.sections.length,
        };
        diffs.push(diff);

        console.log(`  📋 Template #${row.id}: ${row.name} (${row.product_type})`);
        console.log(`     Sections: ${diff.beforeSectionCount} → ${diff.afterSectionCount}`);
        for (const af of addedFields) {
          console.log(`     + ${af.field} → [${af.section}]`);
        }
        console.log('');

        if (!isDryRun) {
          await client.query(
            `UPDATE product_type_templates
             SET layout_config = $1, visible_fields = '{}'
             WHERE id = $2`,
            [JSON.stringify(updated), row.id],
          );
        }

        templatesUpdated++;
        totalFieldsAdded += addedFields.length;
      } else {
        console.log(`  ✓ Template #${row.id}: ${row.name} — already complete`);
      }
    }

    // ─── 2. Migrate product_display_configs ─────────────────

    console.log('\n── Product Display Configs (per-product overrides) ─');

    const configsRes = await client.query(
      `SELECT pdc.id, pdc.product_id, pdc.visible_fields, pdc.layout_config,
              pdc.is_custom, p.name AS product_name
       FROM product_display_configs pdc
       LEFT JOIN products p ON p.id = pdc.product_id
       ORDER BY pdc.id`,
    );

    if (configsRes.rows.length === 0) {
      console.log('  (no per-product configs found)\n');
    }

    for (const row of configsRes.rows) {
      const visibleFields = row.visible_fields;
      const layoutConfig = row.layout_config;

      // Only process if there are visible_fields to migrate
      if (!visibleFields || Object.keys(visibleFields).length === 0) {
        console.log(`  ✓ Config #${row.id} (product ${row.product_id}: ${row.product_name || '?'}) — no visible_fields override`);
        continue;
      }

      const { updated, addedFields } = migrateRow(visibleFields, layoutConfig);

      if (addedFields.length > 0) {
        const diff: MigrationDiff = {
          id: row.id,
          name: `Product ${row.product_id}: ${row.product_name || '?'}`,
          table: 'product_display_configs',
          addedFields,
          beforeSectionCount: (layoutConfig?.sections || []).length,
          afterSectionCount: updated.sections.length,
        };
        diffs.push(diff);

        console.log(`  📋 Config #${row.id} (product ${row.product_id}: ${row.product_name || '?'})`);
        console.log(`     Sections: ${diff.beforeSectionCount} → ${diff.afterSectionCount}`);
        for (const af of addedFields) {
          console.log(`     + ${af.field} → [${af.section}]`);
        }
        console.log('');

        if (!isDryRun) {
          await client.query(
            `UPDATE product_display_configs
             SET layout_config = $1, visible_fields = NULL
             WHERE id = $2`,
            [JSON.stringify(updated), row.id],
          );
        }

        configsUpdated++;
        totalFieldsAdded += addedFields.length;
      } else {
        console.log(`  ✓ Config #${row.id} (product ${row.product_id}) — no fields to migrate`);
      }
    }

    // ─── 3. Summary ────────────────────────────────────────

    console.log('');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('  SUMMARY');
    console.log('═══════════════════════════════════════════════════════════');
    console.log(`  Templates processed: ${templatesRes.rows.length}`);
    console.log(`  Templates updated:   ${templatesUpdated}`);
    console.log(`  Configs processed:   ${configsRes.rows.length}`);
    console.log(`  Configs updated:     ${configsUpdated}`);
    console.log(`  Total fields added:  ${totalFieldsAdded}`);
    console.log('');

    if (isDryRun) {
      console.log('  🔍 DRY RUN — No changes were made to the database.');
      console.log('     Run without --dry-run to apply these changes.');
    } else {
      console.log('  ⚡ LIVE — All changes have been applied to the database.');
    }

    console.log('═══════════════════════════════════════════════════════════');
    console.log('');

  } catch (err) {
    console.error('\n❌ Migration failed:', err);
    process.exit(1);
  } finally {
    await client.end();
    console.log('✓ Database connection closed');
  }
}

main();
