import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MailerModule } from '@nestjs-modules/mailer';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { getDatabaseConfig } from './config/database.config';
import { validateEnvironment } from './config/env.validation';
import { DEFAULT_ACCESS_EXPIRY } from './authentication/token-policy';

// Common
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';
import { RequestContextMiddleware } from './common/middleware/request-context.middleware';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { CsrfGuard } from './common/guards/csrf.guard';
import { MustChangePasswordGuard } from './common/guards/must-change-password.guard';
import { HealthController } from './common/controllers/health.controller';

// Existing Modules
import { AuthenticationModule } from './authentication/authentication.module';
import { UsersModule } from './users/users.module';
import { ProductsModule } from './products/products.module';
import { CategoriesModule } from './categories/categories.module';
import { InventoryModule } from './inventory/inventory.module';
import { CartModule } from './cart/cart.module';
import { OrdersModule } from './orders/orders.module';
import { PaymentsModule } from './payments/payments.module';
import { DeliveryModule } from './delivery/delivery.module';
import { TrackingModule } from './tracking/tracking.module';
import { NotificationsModule } from './notifications/notifications.module';
import { CouponsModule } from './coupons/coupons.module';
import { ReviewsModule } from './reviews/reviews.module';
import { SearchModule } from './search/search.module';
import { AdminModule } from './admin/admin.module';
import { EmailModule } from './email/email.module';
import { ProductImagesModule } from './product-images/product-images.module';

// NEW Enterprise Modules
import { BrandsModule } from './brands/brands.module';
import { TagsModule } from './tags/tags.module';
import { WarehousesModule } from './warehouses/warehouses.module';
import { SuppliersModule } from './suppliers/suppliers.module';
import { PurchaseOrdersModule } from './purchase-orders/purchase-orders.module';
import { UserAddressesModule } from './user-addresses/user-addresses.module';
import { WishlistsModule } from './wishlists/wishlists.module';
import { SettingsModule } from './settings/settings.module';
import { AuditModule } from './audit/audit.module';
import { TaxesModule } from './taxes/taxes.module';
import { RefundsModule } from './refunds/refunds.module';
import { CollectionsModule } from './collections/collections.module';
import { LocationModule } from './location/location.module';
import { PromoBannersModule } from './promo-banners/promo-banners.module';
import { HomepageLayoutsModule } from './homepage-layouts/homepage-layouts.module';
import { ProductDisplayModule } from './product-display/product-display.module';
import { StorageModule } from './storage/storage.module';
import { SessionsModule } from './sessions/sessions.module';
import { RedisModule } from './redis/redis.module';
import { QueuesModule } from './queues/queues.module';
import { REDIS_CLIENT } from './redis/redis.constants';
import { getThrottlerConfig } from './config/throttler.config';

@Module({
  imports: [
    // ─── Config ───────────────────────────────────────────────
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),

    // ─── Redis (shared client; off unless REDIS_ENABLED=true) ──
    RedisModule,

    // ─── BullMQ Background Queues (off unless REDIS_ENABLED=true) ──
    QueuesModule.forRoot(),

    // ─── Event Emitter ────────────────────────────────────────
    EventEmitterModule.forRoot(),

    // ─── Scheduler (Cron) ─────────────────────────────────────
    ScheduleModule.forRoot(),

    // ─── Rate Limiting ────────────────────────────────────────
    // Limits are unchanged; only where the counters live is new: shared
    // in Redis when it is up, this instance's memory when it is not.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService, REDIS_CLIENT],
      useFactory: getThrottlerConfig,
    }),

    // ─── Database ─────────────────────────────────────────────
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: getDatabaseConfig,
    }),

    // ─── Mail ─────────────────────────────────────────────────
    MailerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        transport: {
          host: config.get('SMTP_HOST') || 'smtp.gmail.com',
          port: Number(config.get('SMTP_PORT') ?? 465),
          secure: config.get('SMTP_SECURE') === 'true',
          ignoreTLS: config.get('SMTP_IGNORE_TLS') === 'true',
          auth: {
            user: config.get('SMTP_USER'),
            pass: config.get('SMTP_PASS'),
          },
        },
      }),
    }),

    // ─── JWT (Global) ─────────────────────────────────────────
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: config.get<string>('JWT_ACCESS_EXPIRY') || DEFAULT_ACCESS_EXPIRY },
      }),
      global: true,
    }),

    // ─── Feature Modules ──────────────────────────────────────
    AuthenticationModule,
    UsersModule,
    ProductsModule,
    CategoriesModule,
    InventoryModule,
    CartModule,
    OrdersModule,
    PaymentsModule,
    DeliveryModule,
    TrackingModule,
    NotificationsModule,
    CouponsModule,
    ReviewsModule,
    SearchModule,
    AdminModule,
    EmailModule,
    ProductImagesModule,

    // ─── Enterprise Modules (NEW) ─────────────────────────────
    BrandsModule,
    TagsModule,
    WarehousesModule,
    SuppliersModule,
    PurchaseOrdersModule,
    UserAddressesModule,
    WishlistsModule,
    SettingsModule,
    AuditModule,
    TaxesModule,
    RefundsModule,
    CollectionsModule,
    LocationModule,
    PromoBannersModule,
    HomepageLayoutsModule,
    ProductDisplayModule,
    StorageModule,
    SessionsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Global JWT Auth Guard — applies to ALL routes, use @Public() to skip
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // Global Rate Limiting Guard
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    // B3: double-submit CSRF, only where the mm_rt cookie is the credential
    { provide: APP_GUARD, useClass: CsrfGuard },
    // B5b: 403 PASSWORD_CHANGE_REQUIRED after an admin-assisted reset
    { provide: APP_GUARD, useClass: MustChangePasswordGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // B7b-2: correlation id first, so the access-log line carries it too.
    consumer.apply(RequestContextMiddleware, RequestLoggerMiddleware).forRoutes('{*path}');
  }
}
