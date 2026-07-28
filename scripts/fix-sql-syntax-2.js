const fs = require('fs');
const path = 'src/product-display/product-display.seeder.service.ts';
let code = fs.readFileSync(path, 'utf8');

// The issue is that the SQL query string passed to PostgreSQL literally ends with a backtick character.
// The TypeScript code looks like this:
// await queryRunner.query(`... DO NOTHING;\``);
// or
// await queryRunner.query(`... DO NOTHING;\n    \``);
//
// We want to replace \``); with `);

// Replace \``); with `);
code = code.replace(/\\`\s*`\);/g, '`);');

// Also handle the field_definitions line which is just:
// ... DO NOTHING;`); 
// Wait, if field_definitions has no escaped backtick, why is it failing?
// The user's error says `syntax error at or near "\`"`.
// Let's replace any `\` character at the end of the SQL query.
// A regex to find any backslash-escaped backtick right before the closing backtick:
code = code.replace(/\\`(`\);)/g, '$1');

// And just in case there's whitespace:
code = code.replace(/\\`(\s*`\);)/g, '$1');

// To be absolutely sure, let's remove any backtick character that is directly inside the template literal at the very end
code = code.replace(/`(\s*)`\);/g, '$1`);');

fs.writeFileSync(path, code, 'utf8');
console.log('Fixed');
