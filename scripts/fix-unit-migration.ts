/**
 * Unit Migration Fix Tool
 *
 * Run: npx ts-node scripts/fix-unit-migration.ts
 *
 * Interactive tool to fix suspicious unit assignments after migration.
 * Provides predefined fix rules and prompts for confirmation.
 */

import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as readline from 'readline';

dotenv.config();

async function fixSuspiciousVariants() {
  console.log('🔧 Unit Migration Fix Tool\n');

  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432'),
    username: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || 'alamin',
    database: process.env.DB_DATABASE || 'MIN_MART',
    synchronize: false,
    logging: false,
  });

  await dataSource.initialize();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (query: string): Promise<string> =>
    new Promise((resolve) => rl.question(query, resolve));

  try {
    console.log('This tool will help you fix suspicious unit assignments.\n');
    console.log('Each fix will show the SQL and ask for confirmation.\n');
    console.log('─'.repeat(60) + '\n');

    const fixes = [
      {
        name: 'Eggs: kg → dozen',
        description: 'Products with "egg" in name currently set to kg',
        sql: `
          UPDATE product_variants v
          SET unit = 'dozen', quantity = quantity
          FROM products p
          WHERE v.product_id = p.id
            AND (p.name ILIKE '%egg%' OR p.name ILIKE '%ডিম%')
            AND v.unit = 'kg'
            AND p.deleted_at IS NULL
        `,
      },
      {
        name: 'Milk/Juice: kg → ltr',
        description: 'Liquid products currently set to kg',
        sql: `
          UPDATE product_variants v
          SET unit = 'ltr', quantity = quantity
          FROM products p
          WHERE v.product_id = p.id
            AND (p.name ILIKE '%milk%' OR p.name ILIKE '%juice%'
              OR p.name ILIKE '%দুধ%' OR p.name ILIKE '%জুস%')
            AND v.unit = 'kg'
            AND p.deleted_at IS NULL
        `,
      },
      {
        name: 'Bottles: kg → bottle',
        description: 'Bottle products currently set to kg',
        sql: `
          UPDATE product_variants v
          SET unit = 'bottle', quantity = CEIL(quantity)
          FROM products p
          WHERE v.product_id = p.id
            AND (p.name ILIKE '%bottle%' OR p.name ILIKE '%বোতল%')
            AND v.unit = 'kg'
            AND p.deleted_at IS NULL
        `,
      },
      {
        name: 'Small kg → gm',
        description: 'Variants with quantity < 0.1 kg (better displayed as grams)',
        sql: `
          UPDATE product_variants
          SET unit = 'gm', quantity = quantity * 1000
          WHERE unit = 'kg'
            AND quantity < 0.1
            AND quantity > 0
        `,
      },
    ];

    for (const fix of fixes) {
      // First check how many rows would be affected
      const countSql = fix.sql
        .replace(/UPDATE.*SET.*FROM/s, 'SELECT COUNT(*) as count FROM product_variants v INNER JOIN')
        .replace('WHERE v.product_id = p.id', 'ON v.product_id = p.id WHERE 1=1');

      let affectedCount = 0;
      try {
        const result = await dataSource.query(
          `SELECT COUNT(*) as count FROM product_variants v
           INNER JOIN products p ON v.product_id = p.id
           WHERE p.deleted_at IS NULL AND v.unit = 'kg'`
        );
        affectedCount = parseInt(result[0]?.count || '0');
      } catch {
        // Count query may fail, proceed anyway
      }

      console.log(`📝 Fix: ${fix.name}`);
      console.log(`   ${fix.description}`);
      console.log(`   SQL:\n${fix.sql.trim()}\n`);

      const answer = await question('   Apply this fix? (yes/no/skip): ');

      if (answer.toLowerCase() === 'yes' || answer.toLowerCase() === 'y') {
        try {
          const result = await dataSource.query(fix.sql);
          const rowsAffected = Array.isArray(result) ? result[1] : 0;
          console.log(`   ✅ Applied — ${rowsAffected} variants updated\n`);
        } catch (err) {
          console.log(`   ❌ Error: ${err.message}\n`);
        }
      } else {
        console.log('   ⏭️  Skipped\n');
      }

      console.log('─'.repeat(60) + '\n');
    }

    console.log('✅ Fix process complete!');
    console.log('💡 Run "npm run migration:verify" to check results.\n');
  } catch (error) {
    console.error('❌ Error during fix:', error);
  } finally {
    rl.close();
    await dataSource.destroy();
  }
}

fixSuspiciousVariants()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
