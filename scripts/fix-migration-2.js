const fs = require('fs');
const path = 'src/migrations/1721300000000-CreateProductDisplayTables.ts';
let content = fs.readFileSync(path, 'utf8');

let templatesFixed = 0;
// We are looking for: }'\n      );\n    `);
content = content.replace(/(INSERT INTO "product_type_templates"[\s\S]*?\})'\s*\);\n\s*`\);/g, (match, p1) => {
    templatesFixed++;
    return p1 + "'\n      ) ON CONFLICT (\"product_type\") DO NOTHING;\n    `);";
});

fs.writeFileSync(path, content, 'utf8');
console.log('Fixed templates: ' + templatesFixed);
