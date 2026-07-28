const fs = require('fs');
const path = 'src/product-display/product-display.seeder.service.ts';
let code = fs.readFileSync(path, 'utf8');

// The faulty string generated was:
//     \`);`);
// We need to replace it with:
//     `);
// Notice that the \`); is literally `\`);` in the source code.
code = code.replace(/\\`\);\`\);/g, '`);');

// Let's also check for field_definitions:
// Line 69 is: ... ON CONFLICT ("field_key") DO NOTHING;`);
// Wait, the regex in generate-seeder matched up to `DO NOTHING;`);`?
// No, line 69 currently has: `ON CONFLICT ("field_key") DO NOTHING;`);`
// Is there a backtick inside? No, it's just `... DO NOTHING;`);`
// But wait, the user's issue says: `syntax error at or near "\`"`
// That means the backtick is literally in the query!
// Let's replace any `\`` that appears at the end of the query before the closing `);`.
code = code.replace(/\\`\);\s*`\);/g, '`);');

// And remove any stray \` at the end of SQL queries
code = code.replace(/\\`\s*`\);/g, '`);');

fs.writeFileSync(path, code, 'utf8');
console.log('Fixed');
