import { Controller, Post, Get, Param, Body, ParseIntPipe, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { TrackingLog } from './entities/tracking-log.entity';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Tracking')
@ApiBearerAuth('access-token')
@Controller('tracking')
export class TrackingController {
  constructor(
    @InjectRepository(TrackingLog)
    private readonly trackingLogRepo: Repository<TrackingLog>,
  ) {}

  @Post(':deliveryId/update')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  @ApiOperation({ summary: 'Update delivery agent live location (Delivery Agent)' })
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { latitude: { type: 'number', example: 23.8103 }, longitude: { type: 'number', example: 90.4125 } }, required: ['latitude', 'longitude'] } })
  @ApiStandardErrors()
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
  @ApiOperation({ summary: 'Get latest delivery agent location' })
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  async getLiveLocation(@Param('deliveryId', ParseIntPipe) deliveryId: number) {
    const latest = await this.trackingLogRepo.findOne({
      where: { delivery: { id: deliveryId } },
      order: { timestamp: 'DESC' },
    });
    return latest || { message: 'No tracking data available' };
  }

  @Get(':deliveryId/history')
  @ApiOperation({ summary: 'Get full location history for a delivery' })
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  async getHistory(@Param('deliveryId', ParseIntPipe) deliveryId: number) {
    return this.trackingLogRepo.find({
      where: { delivery: { id: deliveryId } },
      order: { timestamp: 'ASC' },
    });
  }
}
