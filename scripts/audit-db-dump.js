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

  console.log('--- 1. Products Schema ---');
  let res = await client.query(`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_name = 'products'
    ORDER BY ordinal_position;
  `);
  console.table(res.rows);

  console.log('\n--- 2. field_definitions Schema & Data ---');
  res = await client.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns WHERE table_name = 'field_definitions';
  `);
  console.table(res.rows);
  res = await client.query('SELECT * FROM field_definitions LIMIT 5;'); // Just 5 to show structure
  console.log('Sample field_definitions:', JSON.stringify(res.rows, null, 2));

  console.log('\n--- 3. product_type_templates & configs ---');
  res = await client.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns WHERE table_name = 'product_type_templates';
  `);
  console.table(res.rows);
  res = await client.query('SELECT COUNT(*) as count FROM product_type_templates;');
  console.log('Template Count:', res.rows[0].count);
  res = await client.query('SELECT product_type, name, layout_config, visible_fields FROM product_type_templates LIMIT 1;');
  console.log('Sample Template:', JSON.stringify(res.rows, null, 2));

  res = await client.query('SELECT COUNT(*) as count FROM product_display_configs;');
  console.log('Override Configs Count:', res.rows[0].count);
  if (res.rows[0].count > 0) {
    res = await client.query('SELECT * FROM product_display_configs LIMIT 2;');
    console.log('Sample Overrides:', JSON.stringify(res.rows, null, 2));
  }

  res = await client.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns WHERE table_name = 'product_custom_attributes';
  `);
  console.table(res.rows);

  console.log('\n--- 6. Category <-> Product Type ---');
  res = await client.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns WHERE table_name = 'categories';
  `);
  console.table(res.rows);

  res = await client.query(`
    SELECT COUNT(*) as total_products, 
           COUNT(*) FILTER (WHERE product_type IS NULL) as null_type_count
    FROM products;
  `);
  console.log('Product Stats:', res.rows[0]);

  res = await client.query(`
    SELECT product_type, COUNT(*) as count 
    FROM products 
    GROUP BY product_type;
  `);
  console.table(res.rows);

  await client.end();
}
run().catch(console.error);
