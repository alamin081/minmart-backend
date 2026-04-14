import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrackingController } from './tracking.controller';
import { TrackingGateway } from './tracking.gateway';
import { TrackingLog } from './entities/tracking-log.entity';

@Module({
  imports: [TypeOrmModule.forFeature([TrackingLog])],
  controllers: [TrackingController],
  providers: [TrackingGateway],
  exports: [TrackingGateway],
})
export class TrackingModule {}
