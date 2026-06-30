import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LocationController } from './location.controller';
import { LocationService } from './location.service';
import { Warehouse } from '../warehouses/entities/warehouse.entity';
import { UserAddress } from '../user-addresses/entities/user-address.entity';

@Module({
  imports: [
    HttpModule,
    TypeOrmModule.forFeature([Warehouse, UserAddress]),
  ],
  controllers: [LocationController],
  providers: [LocationService],
  exports: [LocationService],
})
export class LocationModule {}
