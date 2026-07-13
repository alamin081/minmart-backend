 import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import helmet from 'helmet';


async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log', 'debug', 'verbose'],
  });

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
  app.use((req, res, next) => {
  if (req.path.includes('restock')) {
    console.log('--- INCOMING RESTOCK REQUEST ---');
    console.log('Body:', req.body);
  }
  next();
});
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

  // Global response interceptor
  app.useGlobalInterceptors(new ResponseInterceptor());

  // CORS
  app.enableCors({
    origin: process.env.FRONTEND_URL || '*',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });

//   app.enableCors({
//   origin: process.env.FRONTEND_URL || 'http://localhost:4000',
//   methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
//   credentials: true,
// });

  const port = process.env.PORT ? parseInt(process.env.PORT) : 3000;
  await app.listen(port);

  Logger.log(
    `🚀 MinMart API running on http://localhost:${port}/api/v1`,
    'Bootstrap',
  );
}
bootstrap();
