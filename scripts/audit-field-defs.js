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

  console.log('=== field_definitions (ALL ROWS) ===');
  const res = await client.query('SELECT field_key, label, data_type, source FROM field_definitions ORDER BY id;');
  console.table(res.rows);
  console.log('Total field_definitions:', res.rows.length);

  console.log('\n=== product_type_templates visible_fields keys (default template) ===');
  const tpl = await client.query("SELECT visible_fields FROM product_type_templates WHERE product_type='default';");
  if (tpl.rows.length > 0) {
    console.log('Default template visible_fields keys:', Object.keys(tpl.rows[0].visible_fields));
  }

  await client.end();
}
run().catch(console.error);
