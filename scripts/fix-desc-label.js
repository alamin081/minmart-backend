const fs = require('fs');
const dotenv = require('dotenv');
const env = dotenv.parse(fs.readFileSync('.env'));
const { Client } = require('pg');
const client = new Client({ user: env.DB_USERNAME, password: env.DB_PASSWORD, host: env.DB_HOST, port: env.DB_PORT, database: env.DB_DATABASE });

async function run() {
  await client.connect();
  
  // Fix: Update field_definitions label for 'description' from 'Full Description' to 'Description'
  // This makes it match the section title and triggers hide_field_label correctly
  const res = await client.query(
    "UPDATE field_definitions SET label = 'Description' WHERE field_key = 'description' AND label = 'Full Description' RETURNING field_key, label"
  );
  console.log('Updated:', JSON.stringify(res.rows));
  
  // Verify the test again
  console.log('\n--- Verifying all label vs section title mismatches ---');
  const templates = await client.query("SELECT product_type, layout_config FROM product_type_templates");
  const fieldDefs = await client.query("SELECT field_key, label FROM field_definitions");
  const fdMap = {};
  for (const fd of fieldDefs.rows) fdMap[fd.field_key] = fd.label;
  
  for (const tmpl of templates.rows) {
    const sections = tmpl.layout_config?.sections || [];
    for (const s of sections) {
      if (s.type === 'FIELD_LIST' && s.fields?.length === 1) {
        const fk = s.fields[0];
        const fdLabel = fdMap[fk] || '(unknown)';
        const match = fdLabel.toLowerCase().trim() === s.title.toLowerCase().trim();
        console.log(`[${tmpl.product_type}] Section "${s.title}" → field "${fk}" → label "${fdLabel}" → ${match ? 'MATCH → hide_field_label' : 'NO MATCH'}`);
      }
    }
  }
  
  await client.end();
}
run().catch(console.error);
