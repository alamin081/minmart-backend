import {
  Controller, Post, Patch, Get, Param, Body,
  ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { DeliveryService } from './delivery.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Delivery')
@ApiBearerAuth('access-token')
@Controller('deliveries')
export class DeliveryController {
  constructor(private readonly deliveryService: DeliveryService) {}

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

  @Get('order/:orderId')
  @ApiOperation({ summary: 'Get delivery details by order ID' })
  @ApiParam({ name: 'orderId', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  getByOrderId(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.deliveryService.getByOrderId(orderId);
  }
}
