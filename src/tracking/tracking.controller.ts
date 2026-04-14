import { Controller, Post, Get, Param, Body, ParseIntPipe, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TrackingLog } from './entities/tracking-log.entity';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('tracking')
export class TrackingController {
  constructor(
    @InjectRepository(TrackingLog)
    private readonly trackingLogRepo: Repository<TrackingLog>,
  ) {}

  @Post(':deliveryId/update')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  async updateLocation(
    @Param('deliveryId', ParseIntPipe) deliveryId: number,
    @Body() body: { latitude: number; longitude: number },
  ) {
    const log = this.trackingLogRepo.create({
      delivery: { id: deliveryId } as any,
      latitude: body.latitude,
      longitude: body.longitude,
    });
    return this.trackingLogRepo.save(log);
  }

  @Get(':deliveryId/live')
  async getLiveLocation(@Param('deliveryId', ParseIntPipe) deliveryId: number) {
    const latest = await this.trackingLogRepo.findOne({
      where: { delivery: { id: deliveryId } },
      order: { timestamp: 'DESC' },
    });
    return latest || { message: 'No tracking data available' };
  }

  @Get(':deliveryId/history')
  async getHistory(@Param('deliveryId', ParseIntPipe) deliveryId: number) {
    return this.trackingLogRepo.find({
      where: { delivery: { id: deliveryId } },
      order: { timestamp: 'ASC' },
    });
  }
}
