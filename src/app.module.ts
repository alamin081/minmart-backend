import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MailerModule } from '@nestjs-modules/mailer';

import { CustomerModule } from './customer/customer.module';
import { CustomerProfileModule } from './customer_profile/customer_profile.module';
import { AuthenticationModule } from './authentication/authentication.module';
import { EmailModule } from './email/email.module';
import { OrdersModule } from './orders/orders.module';
import { ProductsModule } from './products/products.module';
import { ProductImagesModule } from './product-images/product-images.module';
import { InventoryModule } from './inventory/inventory.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),

    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        type: 'postgres',
        synchronize: true,
        autoLoadEntities: true,
        host: 'localhost',
        port: 5432,
        username: 'postgres',
        password: 'alamin',
        database: 'MIN_MART',
      }),
    }),

    MailerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        transport: {
          host: config.get('SMTP_HOST') || 'smtp.gmail.com',
          port: Number(config.get('SMTP_PORT') ?? 465),
          secure: config.get('SMTP_SECURE') === 'true', // SSL
          ignoreTLS: config.get('SMTP_IGNORE_TLS') === 'true',
          auth: {
            user: config.get('SMTP_USER') || 'your_email@gmail.com',
            pass: config.get('SMTP_PASS') || 'your_app_password',
          },
        },
        defaults: {
          from: `"${config.get('APP_NAME') || 'Laundry App'}" <${config.get('SMTP_USER')}>`,
        },
      }),
    }),

    CustomerModule,
    CustomerProfileModule,
    AuthenticationModule,
    EmailModule,
    OrdersModule,
    ProductsModule,
    ProductImagesModule,
    InventoryModule,
  ],
})
export class AppModule {}
