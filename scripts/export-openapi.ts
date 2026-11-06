/**
 * AUTH-1 — deterministic OpenAPI export (docs/api/README.md, "Recommended
 * improvement").
 *
 *   npm run openapi:export            → ../docs/api/openapi.json
 *   npm run openapi:export -- <path>  → another file
 *
 * The app is created in Nest PREVIEW mode: the module graph and the route
 * metadata are built, but no provider is instantiated — so no database or
 * Redis connection is opened, no schema synchronisation can run, and no
 * port is bound. The document uses the same settings as /docs
 * (buildSwaggerConfig) and the same global prefix as main.ts.
 *
 * Env: ConfigModule still loads and validates minmart-backend/.env as the
 * app always does; this script never prints any of it.
 */

import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { buildSwaggerConfig } from '../src/swagger.config';

// Belt and braces on top of preview mode: process env wins over .env in
// ConfigModule, so even an accidental connection attempt would go to a
// closed port, with schema sync off and Redis disabled.
process.env.DB_SYNCHRONIZE = 'false';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '1';
process.env.REDIS_ENABLED = 'false';

async function main(): Promise<void> {
  const out = resolve(process.argv[2] ?? '../docs/api/openapi.json');
  // Imported after the overrides above, so the app module sees them.
  const { AppModule } = await import('../src/app.module');
  const app = await NestFactory.create(AppModule, { preview: true, logger: ['error'], abortOnError: false });
  app.setGlobalPrefix('api/v1');
  const document = SwaggerModule.createDocument(app, buildSwaggerConfig());
  writeFileSync(out, JSON.stringify(document, null, 2) + '\n');
  const paths = Object.keys(document.paths).length;
  console.log(`OpenAPI ${document.openapi} "${document.info.title}" — ${paths} paths → ${out}`);
  await app.close();
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
