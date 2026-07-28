const fs = require('fs');

const sqlPath = 'scripts/seeds.sql';
let content = fs.readFileSync(sqlPath, 'utf8');

// Extract all INSERT INTO blocks
const inserts = [];
const regex = /INSERT INTO [\s\S]*?\);/g;
let match;
while ((match = regex.exec(content)) !== null) {
    inserts.push(match[0]);
}

const seederCode = `import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class ProductDisplaySeederService implements OnModuleInit {
  private readonly logger = new Logger(ProductDisplaySeederService.name);

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    await this.seed();
  }

  async seed() {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    
    // Check if seeded
    const hasTemplates = await queryRunner.query('SELECT COUNT(*) as count FROM "product_type_templates"');
    if (parseInt(hasTemplates[0].count, 10) > 0) {
      this.logger.log('Product Display templates already seeded.');
      await queryRunner.release();
      return;
    }

    this.logger.log('Seeding Product Display field definitions and templates...');
    
    try {
${inserts.map(insert => `      await queryRunner.query(\`${insert.replace(/`/g, '\\`')}\`);`).join('\n\n')}
      
      this.logger.log('Product Display seeding completed.');
    } catch (error) {
      this.logger.error('Failed to seed Product Display data:', error);
    } finally {
      await queryRunner.release();
    }
  }
}
`;

fs.writeFileSync('src/product-display/product-display.seeder.service.ts', seederCode, 'utf8');
console.log('Seeder service generated with ' + inserts.length + ' inserts.');
