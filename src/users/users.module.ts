import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { User } from './entities/user.entity';
import { UserSegment } from './entities/user-segment.entity';
import { Order } from '../orders/entities/order.entity';
import { UserSegmentsService } from './user-segments.service';
import { UserSegmentsController } from './user-segments.controller';
import { SessionsModule } from '../sessions/sessions.module';
import { UserAddressesModule } from '../user-addresses/user-addresses.module';

@Module({
  imports: [
    // Order is registered for the read-only customer-stats aggregate.
    // OrdersModule is not imported: that would be a cycle, since orders
    // depend on users.
    TypeOrmModule.forFeature([User, UserSegment, Order]),
    SessionsModule,
    UserAddressesModule,
  ],
  controllers: [UsersController, UserSegmentsController],
  providers: [UsersService, UserSegmentsService],
  exports: [UsersService, UserSegmentsService],
})
export class UsersModule {}

