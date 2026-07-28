const fs = require('fs');
const path = 'src/migrations/1721300000000-CreateProductDisplayTables.ts';
let content = fs.readFileSync(path, 'utf8');

// 1. Make CREATE TABLE idempotent
content = content.replace(/CREATE TABLE "/g, 'CREATE TABLE IF NOT EXISTS "');

// 2. Make CREATE INDEX idempotent
content = content.replace(/CREATE INDEX "/g, 'CREATE INDEX IF NOT EXISTS "');

// 3. Make field_definitions INSERT idempotent
content = content.replace(/('downloadable_file'[^\)]+);\s*/g, '$1) ON CONFLICT ("field_key") DO NOTHING;\n');

// 4. Make product_type_templates INSERT idempotent
let templatesFixed = 0;
content = content.replace(/INSERT INTO "product_type_templates"[\s\S]*?\}\)'\s*\);/g, (match) => {
    templatesFixed++;
    return match.replace(/\);\s*$/, ') ON CONFLICT ("product_type") DO NOTHING;');
});

fs.writeFileSync(path, content, 'utf8');
console.log('Fixed tables/indexes: true');
console.log('Fixed templates: ' + templatesFixed);
