const fs = require('fs');
const dotenv = require('dotenv');
const env = dotenv.parse(fs.readFileSync('.env'));
const { Client } = require('pg');

const client = new Client({
  user: env.DB_USERNAME || 'postgres',
  password: env.DB_PASSWORD,
  host: env.DB_HOST || 'localhost',
  port: env.DB_PORT || 5432,
  database: env.DB_DATABASE || 'min_mart',
});

const defaultSections = [
  {
    key: 'description',
    type: 'FIELD_LIST',
    title: 'Description',
    order: 0,
    fields: ['description'],
  },
  {
    key: 'highlights',
    type: 'FIELD_LIST',
    title: 'Product Details',
    order: 1,
    fields: [
      'brand',
      'key_features',
      'quantity_unit',
      'country_of_origin',
      'pack_size',
      'item_form',
      'packaging_type',
      'shelf_life',
      'model_name',
    ],
  },
  {
    key: 'compliance',
    type: 'FIELD_LIST',
    title: 'Compliance',
    order: 2,
    fields: ['vat_applicable', 'bsti_approved', 'halal_certified', 'made_in_bangladesh'],
  },
];

async function run() {
  await client.connect();
  console.log('Connected to DB');

  // 1. Update all product_type_templates to use this default layout
  const templates = await client.query('SELECT id, product_type, name FROM product_type_templates');
  console.log(`Found ${templates.rows.length} templates.`);

  for (const tpl of templates.rows) {
    const layoutConfig = { sections: defaultSections };
    await client.query(
      'UPDATE product_type_templates SET layout_config = $1 WHERE id = $2',
      [JSON.stringify(layoutConfig), tpl.id]
    );
    console.log(`Updated template #${tpl.id} (${tpl.name})`);
  }

  // 2. Clear / Reset any non-custom product_display_configs so they use the new template default
  await client.query(
    'UPDATE product_display_configs SET layout_config = $1 WHERE is_custom = false OR layout_config IS NULL',
    [JSON.stringify({ sections: defaultSections })]
  );
  console.log('Updated non-custom product_display_configs.');

  // Also update product_display_configs for all products that don't have custom overrides
  await client.query(
    'UPDATE product_display_configs SET layout_config = $1 WHERE is_custom = false',
    [JSON.stringify({ sections: defaultSections })]
  );

  console.log('Successfully updated default layout sections for all products.');
  await client.end();
}

run().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
