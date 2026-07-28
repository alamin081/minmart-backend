const fs = require('fs');
const path = 'src/product-display/product-display.seeder.service.ts';
let code = fs.readFileSync(path, 'utf8');

// 1. Remove the COUNT(*) check block completely
const countCheckRegex = /\s*\/\/ Check if seeded[\s\S]*?return;\n\s*\}/;
code = code.replace(countCheckRegex, '');

// 2. Add transaction start
const tryRegex = /this\.logger\.log\('Seeding Product Display field definitions and templates\.\.\.'\);\s*try \{/;
code = code.replace(tryRegex, "this.logger.log('Seeding Product Display field definitions and templates...');\n    \n    await queryRunner.startTransaction();\n    try {");

// 3. Add commit transaction
const endTryRegex = /this\.logger\.log\('Product Display seeding completed\.'\);\s*\} catch \(error\) \{/;
code = code.replace(endTryRegex, "await queryRunner.commitTransaction();\n      this.logger.log('Product Display seeding completed.');\n    } catch (error) {");

// 4. Update catch block with rollback and throw
const catchRegex = /this\.logger\.error\('Failed to seed Product Display data:', error\);\s*\} finally \{/;
code = code.replace(catchRegex, "await queryRunner.rollbackTransaction();\n      this.logger.error('Failed to seed Product Display data:', error);\n      throw error;\n    } finally {");

fs.writeFileSync(path, code, 'utf8');
console.log('Done');
