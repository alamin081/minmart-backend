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

  console.log('--- product_custom_attributes schema ---');
  const res = await client.query(`
    SELECT column_name, data_type, is_nullable, character_maximum_length
    FROM information_schema.columns 
    WHERE table_name = 'product_custom_attributes'
    ORDER BY ordinal_position;
  `);
  console.table(res.rows);

  const cons = await client.query(`
    SELECT conname, pg_get_constraintdef(c.oid)
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE conrelid = 'product_custom_attributes'::regclass;
  `);
  console.log('Constraints:', cons.rows);

  await client.end();
}
run().catch(console.error);
