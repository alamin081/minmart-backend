/**
 * T0 (audit E5) — stripStaffOnlyFields / CustomerViewInterceptor.
 */

import { CallHandler, ExecutionContext, StreamableFile } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { STAFF_ONLY_FIELDS, stripStaffOnlyFields } from '../serialization/staff-only-fields';
import { CustomerViewInterceptor } from '../interceptors/customer-view.interceptor';
import { SENSITIVE_FIELDS } from '../../product-display/utils/normalize-product-type';
import { Role } from '../enums/role.enum';

class VariantEntity {
  id = 5;
  price = '80.00';
  cost_price = '55.00';
}

describe('stripStaffOnlyFields', () => {
  it('removes cost_price at any depth, in arrays and entity instances', () => {
    const body = {
      data: [
        { id: 1, cost_price: 10, variants: [new VariantEntity()] },
        { id: 2, items: [{ variant: new VariantEntity(), quantity: 2 }] },
      ],
      meta: { total: 2 },
    };
    const out = stripStaffOnlyFields(body) as any;
    expect(JSON.stringify(out)).not.toContain('cost_price');
    expect(out.data[0].variants[0]).toEqual({ id: 5, price: '80.00' });
    expect(out.data[1].items[0]).toEqual({ variant: { id: 5, price: '80.00' }, quantity: 2 });
    expect(out.meta).toEqual({ total: 2 });
  });

  it('never mutates its input (cached objects stay whole for staff)', () => {
    const cached = { variant: new VariantEntity() };
    stripStaffOnlyFields(cached);
    expect(cached.variant.cost_price).toBe('55.00');
  });

  it('leaves primitives, null, dates, buffers and files as they are', () => {
    const when = new Date('2026-11-06T00:00:00Z');
    const buf = Buffer.from('x');
    const file = new StreamableFile(buf);
    expect(stripStaffOnlyFields(null)).toBeNull();
    expect(stripStaffOnlyFields(7)).toBe(7);
    expect(stripStaffOnlyFields(undefined)).toBeUndefined();
    const out = stripStaffOnlyFields({ when, buf, file });
    expect(out.when).toBe(when);
    expect(out.buf).toBe(buf);
    expect(out.file).toBe(file);
  });

  it('survives a cycle', () => {
    const a: Record<string, unknown> = { id: 1, cost_price: 3 };
    a.self = a;
    const out = stripStaffOnlyFields(a) as Record<string, unknown>;
    expect(out.cost_price).toBeUndefined();
    expect(out.self).toBe(out);
  });

  it('the product-display blocklist builds on the same list', () => {
    for (const f of STAFF_ONLY_FIELDS) expect(SENSITIVE_FIELDS).toContain(f);
  });
});

describe('CustomerViewInterceptor', () => {
  const body = { id: 1, variants: [{ id: 5, cost_price: 55 }] };

  function intercept(user?: { role: Role }, type = 'http') {
    const ctx = {
      getType: () => type,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of(body) };
    return lastValueFrom(new CustomerViewInterceptor().intercept(ctx, next));
  }

  it.each([[undefined], [{ role: Role.USER }], [{ role: Role.DELIVERY_AGENT }]])(
    'strips cost_price for %p',
    async (user) => {
      expect(JSON.stringify(await intercept(user))).not.toContain('cost_price');
    },
  );

  it.each([[Role.ADMIN], [Role.MANAGER], [Role.SUPER_ADMIN]])('keeps cost_price for %s', async (role) => {
    expect(await intercept({ role })).toBe(body);
  });

  it('does not touch non-HTTP contexts', async () => {
    expect(await intercept(undefined, 'ws')).toBe(body);
  });
});

describe('main.ts wiring', () => {
  it('registers CustomerViewInterceptor globally', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const source: string = require('fs').readFileSync(require('path').join(__dirname, '../../main.ts'), 'utf8');
    expect(source).toMatch(/useGlobalInterceptors\(.*new CustomerViewInterceptor\(\)/);
  });
});
