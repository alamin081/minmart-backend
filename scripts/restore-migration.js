const fs = require('fs');
const path = 'src/migrations/1721300000000-CreateProductDisplayTables.ts';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(/CREATE TABLE IF NOT EXISTS "/g, 'CREATE TABLE "');
content = content.replace(/CREATE INDEX IF NOT EXISTS "/g, 'CREATE INDEX "');
content = content.replace(/\) ON CONFLICT \("field_key"\) DO NOTHING;/g, ')');
content = content.replace(/\) ON CONFLICT \("product_type"\) DO NOTHING;/g, ')');

fs.writeFileSync(path, content, 'utf8');
console.log('Restored.');
