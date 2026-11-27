import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  ParseIntPipe,
  UseGuards,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { TrackingLog } from './entities/tracking-log.entity';
import { UpdateLocationDto } from './dto/update-location.dto';
import {
  DeliveryAccessService,
  DeliveryAccessContext,
  canSeeDelivery,
  canWriteLocation,
  isLiveDelivery,
} from '../delivery/delivery-access.service';
import { Delivery } from '../delivery/entities/delivery.entity';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { ApiStandardErrors } from '../common/swagger';
import { TrackingLocationCacheService } from './tracking-location-cache.service';

/** Same reply for "no such delivery" and "not yours", so ids cannot be probed. */
const DELIVERY_NOT_FOUND = 'Delivery not found';

@ApiTags('Tracking')
@ApiBearerAuth('access-token')
@Controller('tracking')
export class TrackingController {
  constructor(
    @InjectRepository(TrackingLog)
    private readonly trackingLogRepo: Repository<TrackingLog>,
    private readonly deliveryAccess: DeliveryAccessService,
    @Optional() private readonly locationCache?: TrackingLocationCacheService,
  ) {}

  /**
   * Record a position. Only the agent assigned to this delivery, and
   * only while it is under way; anyone else is refused before anything
   * is written. Refusals are 403 (a write), and the same for a missing
   * delivery as for someone else's.
   */
  @Post(':deliveryId/update')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  @ApiOperation({ summary: 'Update delivery agent live location (assigned Delivery Agent)' })
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  async updateLocation(
    @Param('deliveryId', ParseIntPipe) deliveryId: number,
    @Body() body: UpdateLocationDto,
    @CurrentUser() user: JwtPayload,
  ) {
    const ctx = await this.deliveryAccess.forDelivery(deliveryId);
    if (!ctx || !canWriteLocation(user, ctx)) {
      throw new ForbiddenException('Not allowed to update the location of this delivery');
    }

    const log = this.trackingLogRepo.create({
      delivery: { id: deliveryId } as Delivery,
      latitude: body.latitude,
      longitude: body.longitude,
    });
    const saved = await this.trackingLogRepo.save(log);
    await this.locationCache?.recordLocation({
      deliveryId,
      orderId: ctx.orderId,
      agentId: user.sub,
      latitude: body.latitude,
      longitude: body.longitude,
      forcePersist: true,
    });
    return saved;
  }

  /**
   * Latest position — for the order's owner, staff and the assigned
   * agent, and only while the delivery is under way.
   */
  @Get(':deliveryId/live')
  @ApiOperation({ summary: 'Get latest delivery agent location (owner, staff or assigned agent)' })
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  async getLiveLocation(
    @Param('deliveryId', ParseIntPipe) deliveryId: number,
    @CurrentUser() user: JwtPayload,
  ) {
    const ctx = await this.visibleDelivery(deliveryId, user);
    if (!isLiveDelivery(ctx)) {
      return { message: 'Live tracking is not active for this delivery' };
    }

    const cached = await this.locationCache?.getLatestLocation(deliveryId);
    if (cached) {
      return {
        delivery: { id: deliveryId },
        latitude: cached.latitude,
        longitude: cached.longitude,
        timestamp: cached.timestamp,
      };
    }

    const latest = await this.trackingLogRepo.findOne({
      where: { delivery: { id: deliveryId } },
      order: { timestamp: 'DESC' },
    });
    return latest || { message: 'No tracking data available' };
  }

  /** Full path — for the order's owner, staff and the assigned agent, in any status. */
  @Get(':deliveryId/history')
  @ApiOperation({ summary: 'Get full location history for a delivery (owner, staff or assigned agent)' })
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  async getHistory(
    @Param('deliveryId', ParseIntPipe) deliveryId: number,
    @CurrentUser() user: JwtPayload,
  ) {
    await this.visibleDelivery(deliveryId, user);
    return this.trackingLogRepo.find({
      where: { delivery: { id: deliveryId } },
      order: { timestamp: 'ASC' },
    });
  }

  /** The delivery's context if the caller may see it; otherwise 404. */
  private async visibleDelivery(deliveryId: number, user: JwtPayload): Promise<DeliveryAccessContext> {
    const ctx = await this.deliveryAccess.forDelivery(deliveryId);
    if (!ctx || !canSeeDelivery(user, ctx)) {
      throw new NotFoundException(DELIVERY_NOT_FOUND);
    }
    return ctx;
  }
}
