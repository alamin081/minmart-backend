import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { Notification } from './entities/notification.entity';
import { EmailModule } from '../email/email.module';

import { OrdersModule } from '../orders/orders.module';
import { SecurityNotificationsListener } from './security-notifications.listener';
import { User } from '../users/entities/user.entity';
import { UserSession } from '../sessions/entities/user-session.entity';

@Module({
  // B7b-2: User + UserSession for the security notifications listener.
  imports: [TypeOrmModule.forFeature([Notification, User, UserSession]), EmailModule, OrdersModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, SecurityNotificationsListener],
  exports: [NotificationsService],
})
export class NotificationsModule {}
