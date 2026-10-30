/**
 * ============================================================
 * B7b-1 — stored XSS: EVERY write path is sanitized (real PostgreSQL)
 * ============================================================
 *
 * Run:  npm run test:integration
 *
 * A THROWAWAY database, MIN_MART_TEST_B7B1, is created in the Docker
 * cluster (DB_HOST/DB_PORT/credentials from .env), its schema built from
 * the application's own entity classes, and dropped at the end. The main
 * database (DB_DATABASE) is never opened.
 *
 * The real ProductsService and ProductDisplayService run against it with
 * RichTextSubscriber registered exactly as ProductsModule registers it.
 * Each test writes a malicious payload through one path and reads the
 * stored value back with raw SQL — what the storefront would receive.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

import * as dotenv from 'dotenv';
import * as path from 'path';
import { DataSource, In } from 'typeorm';
import { RichTextSubscriber } from '../../src/common/security/rich-text.subscriber';
import { ProductsService } from '../../src/products/products.service';
import { ProductDisplayService } from '../../src/product-display/product-display.service';
import { Product } from '../../src/products/entities/product.entity';
import { ProductVariant } from '../../src/products/entities/product-variant.entity';
import { ProductAttribute } from '../../src/products/entities/product-attribute.entity';
import { ProductAttributeValue } from '../../src/products/entities/product-attribute-value.entity';
import { ProductVariantAttributeValue } from '../../src/products/entities/product-variant-attribute-value.entity';
import { ProductTag } from '../../src/products/entities/product-tag.entity';
import { FieldDefinition } from '../../src/product-display/entities/field-definition.entity';
import { ProductTypeTemplate } from '../../src/product-display/entities/product-type-template.entity';
import { ProductDisplayConfig } from '../../src/product-display/entities/product-display-config.entity';
import { ProductCustomAttribute } from '../../src/product-display/entities/product-custom-attribute.entity';
import { ProductRelatedProduct } from '../../src/product-display/entities/product-related-product.entity';
import { FieldDataType } from '../../src/product-display/enums/field-data-type.enum';

dotenv.config();

const TEST_DB = 'MIN_MART_TEST_B7B1';
const HOST = process.env.DB_HOST ?? '';
if (!['localhost', '127.0.0.1'].includes(HOST)) throw new Error(`integration tests run only against a local cluster (got ${HOST})`);
if (process.env.DB_DATABASE === TEST_DB) throw new Error(`DB_DATABASE must not be ${TEST_DB}`);

const credentials = {
  type: 'postgres' as const,
  host: HOST,
  port: Number(process.env.DB_PORT),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
};

const EVIL = '<p>Good rice</p><img src=x onerror="fetch(\'/api/v1/auth/refresh\')"><script>alert(1)</script><a href="javascript:alert(1)">x</a><div class="fixed inset-0">fake login</div>';
const SAFE = '<h3>Cooking</h3><p>Boil <strong>15 min</strong>.</p><ul><li>Rinse</li></ul>';

let admin: DataSource;
let ds: DataSource;
let products: ProductsService;
let display: ProductDisplayService;

/** Nothing executable, no Tailwind class, the harmless text kept. */
function expectInert(stored: string | null) {
  expect(stored).not.toBeNull();
  expect(stored).not.toMatch(/<\s*script|\son[a-z]+\s*=|javascript:|\sclass\s*=/i);
  expect(stored).toContain('Good rice');
}
const row = async (table: string, id: number) => (await ds.query(`SELECT * FROM "${table}" WHERE "id" = $1`, [id]))[0];
let seq = 0;
const name = (p: string) => `${p}-${++seq}-${Date.now()}`;

beforeAll(async () => {
  admin = new DataSource({ ...credentials, database: 'postgres' });
  await admin.initialize();
  await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
  await admin.query(`CREATE DATABASE "${TEST_DB}"`);

  ds = new DataSource({
    ...credentials,
    database: TEST_DB,
    // The application's own entities; schema built in this throwaway DB only.
    entities: [path.join(__dirname, '../../src/**/*.entity.ts')],
    synchronize: true,
    logging: false,
  });
  await ds.initialize();
  new RichTextSubscriber(ds); // as ProductsModule does

  products = new ProductsService(
    ds.getRepository(Product),
    ds.getRepository(ProductVariant),
    ds.getRepository(ProductAttribute),
    ds.getRepository(ProductAttributeValue),
    ds.getRepository(ProductVariantAttributeValue),
    ds.getRepository(ProductTag),
    ds,
    { emit: jest.fn() } as never,
  );
  display = new ProductDisplayService(
    ds.getRepository(FieldDefinition),
    ds.getRepository(ProductTypeTemplate),
    ds.getRepository(ProductDisplayConfig),
    ds.getRepository(ProductCustomAttribute),
    ds.getRepository(ProductRelatedProduct),
    ds.getRepository(Product),
  );
}, 120_000);

afterAll(async () => {
  if (ds?.isInitialized) await ds.destroy();
  if (admin?.isInitialized) {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB}"`);
    await admin.destroy();
  }
});

async function newProduct(over: Record<string, unknown> = {}): Promise<number> {
  const saved = await ds.getRepository(Product).save(ds.getRepository(Product).create({ name: name('p'), slug: name('s'), ...over } as never));
  return (saved as unknown as { id: number }).id;
}

// ═══════════════════════════════════════════════════════════════
describe('products — every write path', () => {
  const RICH = ['description', 'ingredients', 'usage_instruction', 'disclaimer'] as const;
  const all = (v: string) => Object.fromEntries(RICH.map((c) => [c, v]));

  it('ProductsService.create (admin "create product" endpoint)', async () => {
    const created = await products.create({ name: name('create'), ...all(EVIL), variants: [] } as never);
    const r = await row('products', created.id);
    for (const c of RICH) expectInert(r[c]);
  });

  it('ProductsService.update (admin "edit product" endpoint)', async () => {
    const id = await newProduct();
    await products.update(id, all(EVIL) as never);
    const r = await row('products', id);
    for (const c of RICH) expectInert(r[c]);
  });

  it('repository.save of a loaded entity (any service)', async () => {
    const id = await newProduct();
    const repo = ds.getRepository(Product);
    const p = await repo.findOneByOrFail({ id } as never);
    Object.assign(p, all(EVIL));
    await repo.save(p);
    for (const c of RICH) expectInert((await row('products', id))[c]);
  });

  it('repository.update (query builder underneath — no entity instance)', async () => {
    const id = await newProduct();
    await ds.getRepository(Product).update(id, all(EVIL) as never);
    for (const c of RICH) expectInert((await row('products', id))[c]);
  });

  it('explicit query builder UPDATE', async () => {
    const id = await newProduct();
    await ds.createQueryBuilder().update(Product).set(all(EVIL) as never).where('id = :id', { id }).execute();
    for (const c of RICH) expectInert((await row('products', id))[c]);
  });

  it('repository.insert', async () => {
    const res = await ds.getRepository(Product).insert({ name: name('ins'), slug: name('s'), ...all(EVIL) } as never);
    const id = res.identifiers[0].id;
    for (const c of RICH) expectInert((await row('products', id))[c]);
  });

  it('BULK: save([...]) of several products', async () => {
    const repo = ds.getRepository(Product);
    const batch = [1, 2, 3].map(() => repo.create({ name: name('bulk'), slug: name('s'), ...all(EVIL) } as never)) as unknown as Product[];
    const saved = await repo.save(batch);
    for (const p of saved as unknown as Array<{ id: number }>) for (const c of RICH) expectInert((await row('products', p.id))[c]);
  });

  it('BULK: one UPDATE over many rows (WHERE id IN …)', async () => {
    const ids = [await newProduct(), await newProduct(), await newProduct()];
    await ds.getRepository(Product).update({ id: In(ids) } as never, { description: EVIL } as never);
    for (const id of ids) expectInert((await row('products', id)).description);
  });

  it('BULK: multi-row insert in one statement', async () => {
    const res = await ds.createQueryBuilder().insert().into(Product)
      .values([1, 2].map(() => ({ name: name('multi'), slug: name('s'), disclaimer: EVIL })) as never)
      .execute();
    for (const { id } of res.identifiers) expectInert((await row('products', id)).disclaimer);
  });

  it('transaction manager save (the path create() uses)', async () => {
    let id = 0;
    await ds.transaction(async (m) => {
      const p = await m.save(Product, m.create(Product, { name: name('tx'), slug: name('s'), usage_instruction: EVIL } as never));
      id = (p as unknown as { id: number }).id;
    });
    expectInert((await row('products', id)).usage_instruction);
  });

  it('safe formatting is stored unchanged; plain text is stored exactly as typed', async () => {
    const id = await newProduct({ description: SAFE, ingredients: 'Rice & salt — 5 kg' });
    const r = await row('products', id);
    expect(r.description).toBe(SAFE);
    expect(r.ingredients).toBe('Rice & salt — 5 kg');
  });

  it('re-saving a sanitized value does not change it (no double-encoding)', async () => {
    const id = await newProduct({ description: EVIL });
    const first = (await row('products', id)).description;
    await products.update(id, { description: first } as never);
    expect((await row('products', id)).description).toBe(first);
  });

  it('other product columns are not touched', async () => {
    const id = await newProduct({ meta_title: 'Rice <5kg>', description: 'plain' });
    expect((await row('products', id)).meta_title).toBe('Rice <5kg>');
  });
});

// ═══════════════════════════════════════════════════════════════
describe('custom attributes', () => {
  let productId: number;
  beforeAll(async () => (productId = await newProduct()));

  it('addCustomAttribute RICH_TEXT → sanitized', async () => {
    const a = await display.addCustomAttribute(productId, { field_key: name('care'), label: 'Care', data_type: FieldDataType.RICH_TEXT, value: EVIL } as never);
    expectInert((await row('product_custom_attributes', a.id)).value);
  });

  it.each(['warranty_details', 'return_policy', 'description'])('addCustomAttribute keyed %p but typed TEXT → sanitized (storefront renders it as HTML by key)', async (key) => {
    const pid = await newProduct();
    const a = await display.addCustomAttribute(pid, { field_key: key, label: key, data_type: FieldDataType.TEXT, value: EVIL } as never);
    expectInert((await row('product_custom_attributes', a.id)).value);
  });

  it('updateCustomAttribute on a RICH_TEXT field → sanitized', async () => {
    const a = await display.addCustomAttribute(productId, { field_key: name('notes'), label: 'Notes', data_type: FieldDataType.RICH_TEXT, value: '<p>ok</p>' } as never);
    await display.updateCustomAttribute(productId, a.id, { value: EVIL } as never);
    expectInert((await row('product_custom_attributes', a.id)).value);
  });

  it('partial repository.update without the type → sanitized (fail safe)', async () => {
    const a = await display.addCustomAttribute(productId, { field_key: name('x'), label: 'X', data_type: FieldDataType.RICH_TEXT, value: '<p>ok</p>' } as never);
    await ds.getRepository(ProductCustomAttribute).update(a.id, { value: EVIL });
    expectInert((await row('product_custom_attributes', a.id)).value);
  });

  it('a plain TEXT attribute with another key is stored as typed', async () => {
    const a = await display.addCustomAttribute(productId, { field_key: name('origin'), label: 'Origin', data_type: FieldDataType.TEXT, value: 'Bogura <north>' } as never);
    expect((await row('product_custom_attributes', a.id)).value).toBe('Bogura <north>');
  });
});

// ═══════════════════════════════════════════════════════════════
describe('display layouts — HTML_BLOCK section content', () => {
  const layout = () => ({ sections: [{ key: 'h', type: 'HTML_BLOCK', title: 'About', order: 0, content: EVIL }, { key: 'f', type: 'FIELD_LIST', order: 1, fields: ['brand'] }] });
  const content = (r: { layout_config: { sections: Array<{ content?: string }> } }) => r.layout_config.sections[0].content ?? null;

  it('upsertDisplayConfig (create and update)', async () => {
    const pid = await newProduct();
    const c1 = await display.upsertDisplayConfig(pid, { layout_config: layout() } as never);
    expectInert(content(await row('product_display_configs', (c1 as { id: number }).id)));
    const c2 = await display.upsertDisplayConfig(pid, { layout_config: layout() } as never);
    expectInert(content(await row('product_display_configs', (c2 as { id: number }).id)));
  });

  it('display config via repository.update (no service involved)', async () => {
    const pid = await newProduct();
    const c = await display.upsertDisplayConfig(pid, { layout_config: { sections: [] } } as never);
    await ds.getRepository(ProductDisplayConfig).update((c as { id: number }).id, { layout_config: layout() } as never);
    expectInert(content(await row('product_display_configs', (c as { id: number }).id)));
  });

  it('createTemplate — was NOT sanitized before B7b-1', async () => {
    const t = await display.createTemplate({ name: 'T', product_type: name('type'), visible_fields: {}, layout_config: layout() } as never);
    expectInert(content(await row('product_type_templates', (t as { id: number }).id)));
  });

  it('updateTemplate — was NOT sanitized before B7b-1', async () => {
    const t = await display.createTemplate({ name: 'T', product_type: name('type'), visible_fields: {}, layout_config: { sections: [] } } as never);
    await display.updateTemplate((t as { id: number }).id, { layout_config: layout() } as never);
    expectInert(content(await row('product_type_templates', (t as { id: number }).id)));
  });

  it('non-HTML sections are stored unchanged', async () => {
    const pid = await newProduct();
    const c = await display.upsertDisplayConfig(pid, { layout_config: layout() } as never);
    expect((await row('product_display_configs', (c as { id: number }).id)).layout_config.sections[1]).toEqual({ key: 'f', type: 'FIELD_LIST', order: 1, fields: ['brand'] });
  });
});
