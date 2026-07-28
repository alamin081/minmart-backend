/**
 * One-time script: Update all product_type_templates to only have description: true
 * in visible_fields. Run with: node scripts/update-visible-fields.js
 */
const { Client } = require('pg');

async function main() {
  const client = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432'),
    user: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || 'alamin',
    database: process.env.DB_NAME || 'MIN_MART',
  });

  await client.connect();
  console.log('Connected to database');

  // Update all templates to only have description: true
  const updateResult = await client.query(
    `UPDATE product_type_templates SET visible_fields = '{"description": true}'::jsonb`
  );
  console.log(`Updated ${updateResult.rowCount} template(s)`);

  // Verify
  const { rows } = await client.query(
    'SELECT id, name, product_type, visible_fields FROM product_type_templates ORDER BY id'
  );
  console.log('\nUpdated templates:');
  for (const row of rows) {
    console.log(`  [${row.id}] ${row.name} (${row.product_type}): ${JSON.stringify(row.visible_fields)}`);
  }

  await client.end();
  console.log('\nDone!');
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
