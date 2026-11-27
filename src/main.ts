 import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { buildSwaggerConfig } from './swagger.config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { CustomerViewInterceptor } from './common/interceptors/customer-view.interceptor';
import helmet from 'helmet';
// CommonJS function export; the project has no esModuleInterop, so a
// default import would compile to `undefined` at runtime.
import * as cookieParser from 'cookie-parser';
import { corsOptions, parseFrontendOrigin } from './config/cors.config';
import { forwardedHeadersMiddleware, parseClientIpSource, parseTrustedProxies, TrustFn } from './common/http/client-ip';
import { ContextLogger } from './common/logger/context-logger';
import { ConfigService } from '@nestjs/config';
import { RedisIoAdapter } from './tracking/redis-io.adapter';


async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // B7b-2: same levels and format; adds [req:<id>] to lines logged during a request.
    logger: new ContextLogger({ logLevels: ['error', 'warn', 'log', 'debug', 'verbose'] }),
  });

  // B6: trust exactly the proxies listed in TRUSTED_PROXIES (default
  // loopback,uniquelocal — the Next.js container on the Docker network).
  // Validated at startup; see common/http/client-ip.ts for the chain.
  app.set('trust proxy', parseTrustedProxies(process.env.TRUSTED_PROXIES));
  // AUTH-2 (T-CONN A2): the client IP comes from CF-Connecting-IP of a
  // trusted proxy only; a client's own X-Forwarded-For is dropped. Must
  // run before anything reads req.ip (throttler, sessions, audit).
  const trustFn = app.getHttpAdapter().getInstance().get('trust proxy fn') as TrustFn;
  app.use(forwardedHeadersMiddleware(trustFn, parseClientIpSource(process.env.CLIENT_IP_SOURCE), process.env.EDGE_AUTH_SECRET));

  // ─── Startup Environment Check ─────────────────────────────────
  const nodeEnv = process.env.NODE_ENV || 'development';
  const dbSync = process.env.DB_SYNCHRONIZE === 'true';

  logger.log(`🚀 Starting application in ${nodeEnv.toUpperCase()} mode`);

  if (dbSync) {
    logger.warn('⚠️  DB_SYNCHRONIZE is ENABLED — schema will auto-sync');
    if (nodeEnv === 'production') {
      logger.error('🚨 CRITICAL: DB_SYNCHRONIZE should NEVER be true in production!');
      throw new Error('Invalid production configuration: DB_SYNCHRONIZE=true');
    }
  } else {
    logger.log('✅ DB_SYNCHRONIZE is DISABLED — using migrations only');
  }

  // Global prefix
  app.setGlobalPrefix('api/v1');

  // Security headers
  app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
  }));

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Global exception filter
  app.useGlobalFilters(new GlobalExceptionFilter());

  // Global response interceptor; T0: staff-only fields (cost_price) are
  // removed for every caller who is not staff
  app.useGlobalInterceptors(new ResponseInterceptor(), new CustomerViewInterceptor());

  // B3: parse cookies (mm_rt / mm_csrf). Unsigned — the refresh token is
  // a signed JWT already, and mm_csrf is only ever compared, never trusted.
  app.use(cookieParser());

  // CORS — one exact origin, never reflected or wildcarded (B3).
  // FRONTEND_URL is validated at startup (env.validation.ts).
  app.enableCors(corsOptions(parseFrontendOrigin(process.env.FRONTEND_URL || 'http://localhost:4000')));

  // ─── Swagger / OpenAPI Documentation ───────────────────────────
  // Only expose /docs in non-production to prevent leaking API surface in prod
  if (nodeEnv !== 'production') {
    const swaggerConfig = buildSwaggerConfig();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
    logger.log(`📚 Swagger docs available at http://localhost:${process.env.PORT || 3000}/docs`);
  }

  // Multi-instance Socket.IO Redis adapter (only active when REDIS_ENABLED=true;
  // fails open to default in-memory adapter if Redis A is unreachable).
  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis(app.get(ConfigService));
  app.useWebSocketAdapter(redisIoAdapter);

  // Graceful shutdown: ensures RedisService / RedisCacheService / PubSub /
  // Socket.IO Redis adapter / BullMQ workers close cleanly on Docker SIGTERM.
  app.enableShutdownHooks();

  const port = process.env.PORT ? parseInt(process.env.PORT) : 3000;
  // Bind to 0.0.0.0 for Docker container accessibility
  await app.listen(port, '0.0.0.0');

  Logger.log(
    `🚀 MinMart API running on http://localhost:${port}/api/v1`,
    'Bootstrap',
  );
}
bootstrap();
