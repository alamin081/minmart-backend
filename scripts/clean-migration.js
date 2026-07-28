const fs = require('fs');
const path = 'src/migrations/1721300000000-CreateProductDisplayTables.ts';
let content = fs.readFileSync(path, 'utf8');

// Strip out the seed section
const seedMarker = '    // ═══════════════════════════════════════════════════════════════\n    // SEED: Field Definitions';
const index = content.indexOf(seedMarker);

if (index > -1) {
  content = content.substring(0, index) + '  }\n\n  public async down(queryRunner: QueryRunner): Promise<void> {\n    await queryRunner.query(`DROP TABLE "product_related_products"`);\n    await queryRunner.query(`DROP TABLE "product_custom_attributes"`);\n    await queryRunner.query(`DROP TABLE "product_display_configs"`);\n    await queryRunner.query(`DROP TABLE "product_type_templates"`);\n    await queryRunner.query(`DROP TABLE "field_definitions"`);\n  }\n}\n';
  
  // Make CREATE TABLE and CREATE INDEX idempotent
  content = content.replace(/CREATE TABLE "/g, 'CREATE TABLE IF NOT EXISTS "');
  content = content.replace(/CREATE INDEX "/g, 'CREATE INDEX IF NOT EXISTS "');
  
  fs.writeFileSync(path, content, 'utf8');
  console.log('Migration file cleaned and made idempotent.');
} else {
  console.log('Seed marker not found!');
}
