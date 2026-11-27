import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrackingController } from './tracking.controller';
import { TrackingGateway } from './tracking.gateway';
import { TrackingLocationCacheService } from './tracking-location-cache.service';
import { TrackingLog } from './entities/tracking-log.entity';
import { SessionsModule } from '../sessions/sessions.module';
import { DeliveryModule } from '../delivery/delivery.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([TrackingLog]),
    // Blacklist + session-live checks, the same ones JwtAuthGuard runs.
    SessionsModule,
    // DeliveryAccessService: the one rule for who may see or move a
    // delivery. DeliveryModule does not import TrackingModule, so this
    // introduces no cycle.
    DeliveryModule,
  ],
  controllers: [TrackingController],
  providers: [TrackingGateway, TrackingLocationCacheService],
  exports: [TrackingGateway, TrackingLocationCacheService],
})
export class TrackingModule {}
