/**
 * ============================================================
 * B7b-2 — correlation ids (07 §8.8) and error-path audits (§8.4, 8.5, 8.7)
 * ============================================================
 *
 * Real RequestContextMiddleware + RequestLoggerMiddleware + ContextLogger
 * + GlobalExceptionFilter in PRODUCTION mode, over real HTTP. The §8.4
 * and §8.5 checks are "audits as tests": they enumerate call sites in
 * src/, so a new bypass added later fails here.
 */

jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));
// Token-only stubs: the real modules pull in ESM `uuid`; the controller under test is real.
jest.mock('../src/storage/storage.service', () => ({ StorageService: class StorageService {} }));
jest.mock('../src/product-images/product-images.service', () => ({ ProductImagesService: class ProductImagesService {} }));

import * as fs from 'fs';
import * as path from 'path';
import { Body, Controller, Get, Post, UnauthorizedException, INestApplication, Injectable, MiddlewareConsumer, Module, NestMiddleware, NestModule } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { NextFunction, Request, Response } from 'express';
import { RequestContextMiddleware } from '../src/common/middleware/request-context.middleware';
import { RequestLoggerMiddleware } from '../src/common/middleware/request-logger.middleware';
import { ContextLogger } from '../src/common/logger/context-logger';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ProductImagesController } from '../src/product-images/product-images.controller';
import { ProductImagesService } from '../src/product-images/product-images.service';
import { StorageService } from '../src/storage/storage.service';

const SECRET_DETAIL = 'pg-password=hunter2 at /var/lib/internal/bucket-xyz';

@Controller('probe')
class ProbeController {
  @Get('ok') ok() { return { fine: true }; }
  @Get('crash') crash() { throw new Error(SECRET_DETAIL); } // the `throw new Error` shape on a request path
  @Post('login') login(@Body() _b: unknown) { throw new UnauthorizedException('Invalid phone or password'); }
  @Post('login-crash') loginCrash(@Body() _b: unknown) { throw new Error('db down'); }
}

@Injectable()
class ThrowingMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    if (req.originalUrl.startsWith('/boom-mw')) throw new Error(SECRET_DETAIL);
    next();
  }
}

const images = { findOne: jest.fn() };
const storage = { getServingUrl: jest.fn() };

@Module({
  controllers: [ProbeController, ProductImagesController],
  providers: [{ provide: ProductImagesService, useValue: images }, { provide: StorageService, useValue: storage }],
})
class TestAppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware, RequestLoggerMiddleware, ThrowingMiddleware).forRoutes('{*path}');
  }
}

let app: INestApplication;
let logged: string[] = [];
const prevEnv = process.env.NODE_ENV;

beforeAll(async () => {
  process.env.NODE_ENV = 'production';
  const ref = await Test.createTestingModule({ imports: [TestAppModule] }).compile();
  app = ref.createNestApplication({ logger: new ContextLogger() });
  app.useGlobalFilters(new GlobalExceptionFilter());
  await app.init();
});
afterAll(async () => {
  await app.close();
  process.env.NODE_ENV = prevEnv;
});
beforeEach(() => {
  logged = [];
  const capture = (chunk: unknown) => (logged.push(String(chunk)), true);
  jest.spyOn(process.stdout, 'write').mockImplementation(capture as never);
  jest.spyOn(process.stderr, 'write').mockImplementation(capture as never);
  images.findOne.mockReset();
  storage.getServingUrl.mockReset();
});
afterEach(() => jest.restoreAllMocks());

const http = () => request(app.getHttpServer());
const waitForLogs = () => new Promise((r) => setTimeout(r, 30)); // the access line is written on 'finish'

// ═══════════════════════════════════════════════════════════════
describe('§8.8 correlation id', () => {
  it('every response carries X-Request-Id (a UUID when none was sent)', async () => {
    const res = await http().get('/probe/ok').expect(200);
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a 500 shows the same id in the header, the body and the server log line — and nothing else', async () => {
    const res = await http().get('/probe/crash').expect(500);
    const id = res.headers['x-request-id'];
    expect(res.body.requestId).toBe(id);
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    expect(res.body).not.toHaveProperty('stack');
    await waitForLogs();
    const lines = logged.filter((l) => l.includes(`[req:${id}]`));
    expect(lines.some((l) => l.includes('GET /probe/crash 500'))).toBe(true); // access line
    expect(lines.some((l) => l.includes('Unhandled exception'))).toBe(true); // the real cause, server-side only
  });

  it('two concurrent requests keep their own ids (no leakage across requests)', async () => {
    const [a, b] = await Promise.all([http().get('/probe/crash'), http().get('/probe/crash')]);
    expect(a.body.requestId).not.toBe(b.body.requestId);
    expect(a.body.requestId).toBe(a.headers['x-request-id']);
    expect(b.body.requestId).toBe(b.headers['x-request-id']);
  });

  it('a safe inbound X-Request-Id is adopted', async () => {
    const res = await http().get('/probe/ok').set('X-Request-Id', 'edge-abc123.def_456');
    expect(res.headers['x-request-id']).toBe('edge-abc123.def_456');
  });

  it.each([['with spaces and a newline', 'x y\nFAKE LOG LINE'], ['too short', 'abc'], ['too long', 'a'.repeat(65)], ['with markup', '<script>x</script>']])(
    'an unsafe inbound X-Request-Id (%s) is replaced — clients cannot write into the logs',
    async (_label, bad) => {
      const res = await http().get('/probe/ok').set('X-Request-Id', bad.replace(/\n/g, ' '));
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    },
  );

  it('a valid CF-Ray is added to the log tag; an invalid one is ignored', async () => {
    await http().get('/probe/crash').set('CF-Ray', 'a52b23bc2d9472e3-CGP');
    await http().get('/probe/crash').set('CF-Ray', 'bad ray<>');
    await waitForLogs();
    expect(logged.some((l) => l.includes('[cf:a52b23bc2d9472e3-CGP]'))).toBe(true);
    expect(logged.some((l) => l.includes('bad ray'))).toBe(false);
  });

  it('log lines outside a request carry no tag', () => {
    new ContextLogger('Startup').log('booting');
    expect(logged.join('')).toContain('booting');
    expect(logged.join('')).not.toContain('[req:');
  });
});

// ═══════════════════════════════════════════════════════════════
describe('§8.7 an error thrown in middleware', () => {
  it('becomes a generic 500 with a requestId — no stack, no message', async () => {
    const res = await http().get('/boom-mw').expect(500);
    expect(res.body).toMatchObject({ success: false, message: expect.any(String), requestId: res.headers['x-request-id'] });
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|bucket-xyz|at \/|\.ts:\d+/);
    expect(res.body).not.toHaveProperty('stack');
  });
});

// ═══════════════════════════════════════════════════════════════
describe('§8.5 @Res() handlers', () => {
  const SRC = path.join(__dirname, '..', 'src');
  const files: string[] = [];
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!/tests?$/.test(e.name)) walk(p); } else if (p.endsWith('.controller.ts')) files.push(p);
  });
  walk(SRC);

  /** Every method that takes @Res(): its file and the body text up to the next method. */
  function resHandlers() {
    const out: Array<{ file: string; body: string }> = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      const re = /@Res\(\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const start = src.indexOf('{', src.indexOf(')', m.index));
        const next = src.slice(start + 1).search(/\n\s{2}(@|async |private |public |protected )/);
        out.push({ file: path.relative(SRC, f).replace(/\\/g, '/'), body: src.slice(start, next < 0 ? undefined : start + 1 + next) });
      }
    }
    return out;
  }

  it('the inventory of @Res() handlers is exactly the six reviewed ones (a new one must be reviewed)', () => {
    expect(resHandlers().map((h) => h.file).sort()).toEqual([
      'categories/categories.controller.ts',
      'collections/collections.controller.ts',
      'inventory/inventory.controller.ts',
      'product-images/product-images.controller.ts',
      'promo-banners/promo-banners.controller.ts',
      'storage/storage.controller.ts',
    ]);
  });

  it('none of them writes an error body by hand: no res.status(4xx/5xx).json/send', () => {
    for (const h of resHandlers()) {
      expect([h.file, /res\.status\(\s*(4|5)\d\d\s*\)\s*\.\s*(json|send)/.test(h.body)]).toEqual([h.file, false]);
    }
  });

  it('a real one (product image): "not found" goes through the filter — JSON, requestId, no stack', async () => {
    images.findOne.mockResolvedValue(null);
    const res = await http().get('/product-images/file/999').expect(404);
    expect(res.body).toMatchObject({ success: false, message: 'Image not found', requestId: res.headers['x-request-id'] });
    expect(res.body).not.toHaveProperty('stack');
  });

  it('a real one (product image): an internal failure is a generic 500 — the storage error text never leaks', async () => {
    images.findOne.mockResolvedValue({ id: 1, media_asset_id: 7 });
    storage.getServingUrl.mockRejectedValue(new Error(SECRET_DETAIL));
    const res = await http().get('/product-images/file/1').expect(500);
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|bucket-xyz/);
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });
});

// ═══════════════════════════════════════════════════════════════
describe('§8.4 handlers returning an error-shaped success', () => {
  // Reviewed: SUPER_ADMIN-only "test this storage provider" — success:false IS the
  // diagnostic result (200), not a swallowed request error.
  const REVIEWED = ['storage/storage-admin.service.ts'];

  it('no controller or service returns { success: false } instead of throwing', () => {
    const hits: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!/^(tests?|migrations)$/.test(e.name)) walk(p); }
      else if (/\.(controller|service)\.ts$/.test(p) && /return\s*\{[^}]*success\s*:\s*false/.test(fs.readFileSync(p, 'utf8'))) hits.push(p);
    });
    const src = path.join(__dirname, '..', 'src');
    walk(src);
    expect(hits.map((h) => path.relative(src, h).replace(/\\/g, '/'))).toEqual(REVIEWED);
  });
});

// ═══════════════════════════════════════════════════════════════
describe('§8.6 WebSocket error payloads are fixed strings', () => {
  const gateways = (() => {
    const out: Array<{ file: string; src: string }> = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!/^tests?$/.test(e.name)) walk(p); }
      else if (p.endsWith('.ts') && fs.readFileSync(p, 'utf8').includes('@WebSocketGateway')) out.push({ file: p, src: fs.readFileSync(p, 'utf8') });
    });
    walk(path.join(__dirname, '..', 'src'));
    return out;
  })();

  it('there is one gateway (tracking) — a new one must be reviewed', () => {
    expect(gateways.map((g) => path.basename(g.file))).toEqual(['tracking.gateway.ts']);
  });

  it("every { event: 'error' } reply carries a string literal or a named constant, never an error's text", () => {
    for (const { src } of gateways) {
      const replies = [...src.matchAll(/event:\s*'error',\s*data:\s*\{\s*message:\s*([^}]+?)\s*\}/g)].map((m) => m[1]);
      expect(replies.length).toBeGreaterThan(0);
      for (const r of replies) expect(r).toMatch(/^('[^'$`]*'|[A-Z][A-Z0-9_]*)$/);
    }
  });

  it('no client.emit / server.emit / reply object includes an exception message or stack', () => {
    for (const { src } of gateways) {
      const payloads = [
        ...src.matchAll(/\.emit\([^;]*?\);/gs),
        ...src.matchAll(/return\s*\{\s*event:[^;]*?\};/gs),
      ].map((m) => m[0]);
      for (const p of payloads) expect([p, /\b(e|err|error)\.(message|stack)\b/.test(p)]).toEqual([p, false]);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
describe('§8.3 no secrets in logs', () => {
  const PASSWORD = 'Sup3r-Secret-Pw!';
  const BEARER = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjMzfQ.c2lnbmF0dXJlLXNlY3JldA';
  const COOKIE = 'mm_refresh=refresh-secret-value-123';

  it.each([['/probe/login', 401], ['/probe/login-crash', 500]])(
    'POST %s (%p) with a password body, a bearer token and a refresh cookie: none of them reaches a log line',
    async (url, status) => {
      await http().post(url).set('Authorization', `Bearer ${BEARER}`).set('Cookie', COOKIE)
        .send({ phone: '01990000920', password: PASSWORD }).expect(status);
      await waitForLogs();
      const all = logged.join('');
      expect(all).toContain(url); // the access line is there…
      for (const secret of [PASSWORD, BEARER, 'refresh-secret-value-123', '01990000920']) expect(all).not.toContain(secret); // …without them
    },
  );

  it('static: no logger/console call in src interpolates a password, token, secret, hash, cookie or Authorization value', () => {
    const hits: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!/^(tests?|migrations)$/.test(e.name)) walk(p); return; }
      if (!p.endsWith('.ts') || p.endsWith('.spec.ts')) return;
      const src = fs.readFileSync(p, 'utf8');
      for (const m of src.matchAll(/(logger|console)\.(log|warn|error|debug|verbose|info)\(([^;]*?)\);/gs)) {
        if (/\$\{[^}]*(password|passwd|token|secret|authorization|cookie|otp|hash)[^}]*\}/i.test(m[3])) hits.push(`${path.basename(p)}: ${m[0].slice(0, 80)}`);
      }
    });
    walk(path.join(__dirname, '..', 'src'));
    expect(hits).toEqual([]);
  });
});
