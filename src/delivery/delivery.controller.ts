import {
  Controller, Post, Patch, Get, Param, Body,
  ParseIntPipe, UseGuards, NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { DeliveryService } from './delivery.service';
import { DeliveryAccessService, canSeeDelivery, isAssignedAgent } from './delivery-access.service';
import { isStaffRole } from '../common/helpers/ownership.helper';
import { toCustomerDelivery } from './delivery-views';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Delivery')
@ApiBearerAuth('access-token')
@Controller('deliveries')
export class DeliveryController {
  constructor(
    private readonly deliveryService: DeliveryService,
    private readonly deliveryAccess: DeliveryAccessService,
  ) {}

  @Post('assign')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'Assign a delivery agent to an order (Admin/Manager)' })
  @ApiBody({ schema: { type: 'object', properties: { order_id: { type: 'number', example: 1 }, agent_id: { type: 'number', example: 5 } }, required: ['order_id', 'agent_id'] } })
  @ApiStandardErrors()
  assignAgent(@Body('order_id') orderId: number, @Body('agent_id') agentId: number) {
    return this.deliveryService.assignAgent(orderId, agentId);
  }

  @Patch(':id/accept')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  @ApiOperation({ summary: 'Accept a delivery assignment (Delivery Agent)' })
  @ApiParam({ name: 'id', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  accept(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') agentId: number) {
    return this.deliveryService.accept(id, agentId);
  }

  @Patch(':id/pickup')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  @ApiOperation({ summary: 'Mark order as picked up (Delivery Agent)' })
  @ApiParam({ name: 'id', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  pickup(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') agentId: number) {
    return this.deliveryService.pickup(id, agentId);
  }

  @Patch(':id/deliver')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  @ApiOperation({ summary: 'Mark order as delivered (Delivery Agent)' })
  @ApiParam({ name: 'id', description: 'Delivery ID', example: 1 })
  @ApiStandardErrors()
  deliver(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') agentId: number) {
    return this.deliveryService.deliver(id, agentId);
  }

  @Get('my')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  @ApiOperation({ summary: 'Get my delivery assignments (Delivery Agent)' })
  @ApiStandardErrors()
  getMyDeliveries(@CurrentUser('sub') agentId: number) {
    return this.deliveryService.getMyDeliveries(agentId);
  }

  /**
   * The response carries the agent's user record and the order's
   * shipping details, so it is limited to the order's owner, staff and
   * the assigned agent. Anyone else gets the same 404 as for an order
   * that does not exist, so ids cannot be probed.
   */
  @Get('order/:orderId')
  @ApiOperation({ summary: 'Get delivery details by order ID (owner, staff or assigned agent)' })
  @ApiParam({ name: 'orderId', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  async getByOrderId(
    @Param('orderId', ParseIntPipe) orderId: number,
    @CurrentUser() user: JwtPayload,
  ) {
    const ctx = await this.deliveryAccess.forOrder(orderId);
    if (!ctx || !canSeeDelivery(user, ctx)) {
      throw new NotFoundException('Delivery not found');
    }
    const delivery = await this.deliveryService.getByOrderId(orderId);
    // T0 (ACR-010): staff and the assigned rider get the full row; the
    // order's owner gets the customer view (rider name only)
    return isStaffRole(user.role) || isAssignedAgent(user, ctx) ? delivery : toCustomerDelivery(delivery);
  }
}
