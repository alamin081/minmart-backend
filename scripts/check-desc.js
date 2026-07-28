const fs = require('fs');
const dotenv = require('dotenv');
const env = dotenv.parse(fs.readFileSync('.env'));
const { Client } = require('pg');
const client = new Client({ user: env.DB_USERNAME, password: env.DB_PASSWORD, host: env.DB_HOST, port: env.DB_PORT, database: env.DB_DATABASE });

async function run() {
  await client.connect();
  
  const r1 = await client.query("SELECT field_key, label FROM field_definitions WHERE field_key = 'description'");
  console.log('description field_def:', JSON.stringify(r1.rows));
  
  const r2 = await client.query("SELECT layout_config FROM product_type_templates WHERE product_type = 'food'");
  const sections = r2.rows[0]?.layout_config?.sections || [];
  const descSection = sections.find(s => s.fields?.includes('description'));
  console.log('Description section:', JSON.stringify(descSection));
  
  await client.end();
}
run().catch(console.error);
