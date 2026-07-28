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

  // 1. All card_configs
  console.log('=== ALL product_type_templates card_config ===\n');
  const res = await client.query('SELECT product_type, name, card_config FROM product_type_templates ORDER BY id;');
  for (const row of res.rows) {
    console.log(`--- ${row.product_type} (${row.name}) ---`);
    console.log(JSON.stringify(row.card_config, null, 2));
    console.log('');
  }

  // 2. Check if all card_configs are identical
  const configs = res.rows.map(r => JSON.stringify(r.card_config));
  const allSame = configs.every(c => c === configs[0]);
  console.log('All card_configs identical?', allSame);
  if (!allSame) {
    const unique = [...new Set(configs)];
    console.log('Unique configs count:', unique.length);
  }

  // 3. Sample product listing response
  console.log('\n=== Sample GET /products response (first product) ===');
  const prodRes = await client.query(`
    SELECT p.id, p.name, p.product_type, p.slug
    FROM products p 
    LIMIT 1;
  `);
  console.log(JSON.stringify(prodRes.rows[0], null, 2));

  await client.end();
}
run().catch(console.error);
