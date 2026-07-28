const fs = require('fs');
const dotenv = require('dotenv');
const env = dotenv.parse(fs.readFileSync('.env'));

const { Client } = require('pg');
const client = new Client({
  user: env.DB_USERNAME || 'postgres',
  password: env.DB_PASSWORD,
  host: env.DB_HOST || 'localhost',
  port: env.DB_PORT || 5432,
  database: env.DB_DATABASE || 'min_mart'
});

async function run() {
  await client.connect();
  
  console.log('\n--- PHASE 1: Database Verification ---');
  const res = await client.query('SELECT product_type, name FROM product_type_templates ORDER BY product_type;');
  console.log('Templates Count:', res.rows.length);
  console.table(res.rows);
  
  const fields = await client.query('SELECT field_key, source, is_system FROM field_definitions;');
  console.log('Fields Count:', fields.rows.length);
  const required = ['category', 'brand', 'tags', 'description', 'price', 'compare_at_price', 'quantity_unit', 'variant_attributes', 'gallery'];
  const keys = fields.rows.map(r => r.field_key);
  console.log('Missing critical fields:', required.filter(f => !keys.includes(f)));

  console.log('\n--- PHASE 6: Database Consistency Check ---');
  const badTpl = await client.query('SELECT product_type FROM product_type_templates WHERE visible_fields IS NULL OR layout_config IS NULL');
  console.log('Orphan/Bad templates:', badTpl.rows.length);

  console.log('\n--- Preparing test products for Phase 4 ---');
  const p1 = await client.query('SELECT id FROM products LIMIT 1 OFFSET 0;');
  const p2 = await client.query('SELECT id FROM products LIMIT 1 OFFSET 1;');
  const p3 = await client.query('SELECT id FROM products LIMIT 1 OFFSET 2;');
  const id1 = p1.rows[0].id;
  const id2 = p2.rows[0].id;
  const id3 = p3.rows[0].id;
  
  await client.query('UPDATE products SET product_type = $1 WHERE id = $2', ['electronics', id1]);
  await client.query('UPDATE products SET product_type = $1 WHERE id = $2', ['food', id2]);

  console.log('\n--- PHASE 4: Template Resolution Logic Test ---');
  let fetchRes = await fetch('http://localhost:3000/api/v1/product-display/product/' + id1);
  let data = await fetchRes.json();
  console.log('Product', id1, '(electronics) resolved template:', data.data?.template?.name || 'Default Fallback');
  
  fetchRes = await fetch('http://localhost:3000/api/v1/product-display/product/' + id2);
  data = await fetchRes.json();
  console.log('Product', id2, '(food) resolved template:', data.data?.template?.name || 'Default Fallback');
  
  fetchRes = await fetch('http://localhost:3000/api/v1/product-display/product/' + id3);
  data = await fetchRes.json();
  console.log('Product', id3, '(null) resolved fallback template:', data.data?.template?.name || 'Default Fallback');
  
  await client.query('UPDATE products SET product_type = NULL WHERE id IN ($1, $2)', [id1, id2]);
  
  console.log('\n--- PHASE 5: Admin Flow Verification ---');
  fetchRes = await fetch('http://localhost:3000/api/v1/product-display/product/' + id1 + '/reset', { method: 'POST' });
  console.log('Reset display config response:', fetchRes.status);
  
  await client.end();
}
run().catch(console.error);
