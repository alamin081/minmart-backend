import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { DeliveryAccessService } from './delivery-access.service';
import { Delivery } from './entities/delivery.entity';
import { Order } from '../orders/entities/order.entity';
import { User } from '../users/entities/user.entity';
import { OrdersModule } from '../orders/orders.module';

@Module({
  imports: [TypeOrmModule.forFeature([Delivery, Order, User]), OrdersModule],
  controllers: [DeliveryController],
  providers: [DeliveryService, DeliveryAccessService],
  // DeliveryAccessService is the one definition of who may see a
  // delivery; TrackingModule imports it rather than keeping a copy.
  exports: [DeliveryService, DeliveryAccessService],
})
export class DeliveryModule {}
