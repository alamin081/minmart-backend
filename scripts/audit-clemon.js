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
  
  const products = await client.query("SELECT id, name, description, category_id, product_type FROM products WHERE name ILIKE '%Clemon%';");
  console.log('Clemon Products found:', products.rows.length);
  console.table(products.rows);
  
  if (products.rows.length > 0) {
    const p = products.rows[0];
    console.log('Fetching display config for product', p.id);
    const config = await client.query('SELECT * FROM product_display_configs WHERE product_id = $1;', [p.id]);
    console.log('Config:', JSON.stringify(config.rows, null, 2));

    console.log('\n--- Fetching API Data ---');
    try {
      const fetchRes = await fetch('http://localhost:3000/api/v1/product-display/product/' + p.id);
      const data = await fetchRes.json();
      console.log('Resolved Display Data:', JSON.stringify(data.data, null, 2));
    } catch(e) {
      console.log('API call failed, maybe backend is not running?', e.message);
    }
  }
  
  await client.end();
}
run().catch(console.error);
