/**
 * T0 (ACR-005) — include_deleted is parsed strictly, with the same
 * ValidationPipe options as main.ts.
 */

import { ValidationPipe } from '@nestjs/common';
import { ProductFilterDto } from '../../products/dto/product-filter.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

async function parse(query: Record<string, string>): Promise<ProductFilterDto> {
  return pipe.transform(query, { type: 'query', metatype: ProductFilterDto });
}

describe('ProductFilterDto.include_deleted (QueryBoolean)', () => {
  it.each([['true'], ['1'], ['TRUE'], [' true ']])('%p → true', async (v) => {
    expect((await parse({ include_deleted: v })).include_deleted).toBe(true);
  });

  it.each([['false'], ['0'], [''], ['yes'], ['no']])('%p → false (was true before T0)', async (v) => {
    expect((await parse({ include_deleted: v })).include_deleted).toBe(false);
  });

  it('absent → undefined', async () => {
    expect((await parse({})).include_deleted).toBeUndefined();
  });
});
