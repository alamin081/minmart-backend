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

// Common
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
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

@Module({
  imports: [
    // ─── Config ───────────────────────────────────────────────
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),

    // ─── Event Emitter ────────────────────────────────────────
    EventEmitterModule.forRoot(),

    // ─── Scheduler (Cron) ─────────────────────────────────────
    ScheduleModule.forRoot(),

    // ─── Rate Limiting ────────────────────────────────────────
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ([{
        ttl: config.get<number>('THROTTLE_TTL') || 60000,
        limit: config.get<number>('THROTTLE_LIMIT') || 100,
      }]),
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
        signOptions: { expiresIn: config.get<string>('JWT_ACCESS_EXPIRY') || '15m' },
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
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes('{*path}');
  }
}
