import {
  Controller,
  Post,
  Patch,
  Get,
  Param,
  Body,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { DeliveryService } from './delivery.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('deliveries')
export class DeliveryController {
  constructor(private readonly deliveryService: DeliveryService) {}

  @Post('assign')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  assignAgent(@Body('order_id') orderId: number, @Body('agent_id') agentId: number) {
    return this.deliveryService.assignAgent(orderId, agentId);
  }

  @Patch(':id/accept')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  accept(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') agentId: number) {
    return this.deliveryService.accept(id, agentId);
  }

  @Patch(':id/pickup')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  pickup(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') agentId: number) {
    return this.deliveryService.pickup(id, agentId);
  }

  @Patch(':id/deliver')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  deliver(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') agentId: number) {
    return this.deliveryService.deliver(id, agentId);
  }

  @Get('my')
  @UseGuards(RolesGuard)
  @Roles(Role.DELIVERY_AGENT)
  getMyDeliveries(@CurrentUser('sub') agentId: number) {
    return this.deliveryService.getMyDeliveries(agentId);
  }

  @Get('order/:orderId')
  getByOrderId(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.deliveryService.getByOrderId(orderId);
  }
}
