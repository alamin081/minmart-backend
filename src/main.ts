 import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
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
import { parseTrustedProxies } from './common/http/client-ip';
import { ContextLogger } from './common/logger/context-logger';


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
    const swaggerConfig = new DocumentBuilder()
      .setTitle('MinMart API')
      .setDescription('MinMart Grocery E-Commerce REST API Documentation')
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'access-token',
      )
      .addTag('Auth', 'User authentication — signup, login, token refresh, password reset')
      .addTag('Users', 'User profile and admin user management')
      .addTag('User Segments', 'User segment requests and admin verification')
      .addTag('Products', 'Product CRUD, variants, tags, and attributes')
      .addTag('Categories', 'Category tree, CRUD, images, and product listing')
      .addTag('Orders', 'Order creation, listing, status updates, and invoices')
      .addTag('Cart', 'Shopping cart management')
      .addTag('Payments', 'Payment initiation and SSLCommerz IPN callbacks')
      .addTag('Inventory', 'Stock management, restocking, reservations, batches, and movements')
      .addTag('Coupons', 'Coupon CRUD and validation')
      .addTag('Delivery', 'Delivery assignment and status tracking')
      .addTag('Reviews', 'Product reviews — create, update, delete')
      .addTag('Admin', 'Admin analytics — sales, revenue, orders, stock alerts')
      .addTag('Purchase Orders', 'Purchase order management and stock receiving')
      .addTag('Product Images', 'Product image upload, serving, and management')
      .addTag('Notifications', 'User notifications and read status')
      .addTag('Audit', 'Audit trail logs')
      .addTag('Brands', 'Brand CRUD')
      .addTag('Tags', 'Product tag CRUD')
      .addTag('Warehouses', 'Warehouse CRUD')
      .addTag('Suppliers', 'Supplier CRUD')
      .addTag('Settings', 'System settings management')
      .addTag('Wishlists', 'User wishlist management')
      .addTag('Search', 'Product search, suggestions, and search analytics')
      .addTag('Tracking', 'Delivery location tracking')
      .addTag('User Addresses', 'User address CRUD')
      .addTag('Collections', 'Product collection CRUD, manual/auto collections')
      .addTag('Location', 'Reverse geocoding and serviceability checks')
      .addTag('Promo Banners', 'Promotional banner management')
      .addTag('Homepage Layouts', 'Homepage layout zone configuration')
      .addTag('Storage Admin', 'Storage provider configuration (Super Admin)')
      .addTag('Storage', 'Public blob serving for DB-stored assets')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
    logger.log(`📚 Swagger docs available at http://localhost:${process.env.PORT || 3000}/docs`);
  }

  const port = process.env.PORT ? parseInt(process.env.PORT) : 3000;
  // Bind to 0.0.0.0 for Docker container accessibility
  await app.listen(port, '0.0.0.0');

  Logger.log(
    `🚀 MinMart API running on http://localhost:${port}/api/v1`,
    'Bootstrap',
  );
}
bootstrap();
