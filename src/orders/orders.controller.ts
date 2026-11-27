import {
  Controller, Get, Post, Patch, Body, Param,
  Query, ParseIntPipe, UseGuards, Headers, Optional,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiBody, ApiHeader } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { InvoiceService } from './invoice.service';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { OrderQueryDto } from './dto/order-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { OrderStatus } from '../common/enums/order-status.enum';
import { ApiStandardErrors } from '../common/swagger';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';

@ApiTags('Orders')
@ApiBearerAuth('access-token')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly invoiceService: InvoiceService,
    @Optional() private readonly idempotencyService?: IdempotencyService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a new order' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional client-generated unique key (8-128 chars) to prevent duplicate orders on retry. Reusing the same key with a different payload returns 409.',
  })
  @ApiStandardErrors()
  create(
    @CurrentUser('sub') userId: number,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (this.idempotencyService && idempotencyKey) {
      return this.idempotencyService.execute(
        {
          scope: 'orders:create',
          actorId: userId,
          key: idempotencyKey,
          payload: dto,
          ttlSeconds: 24 * 60 * 60,
        },
        () => this.ordersService.create(userId, dto, idempotencyKey),
      );
    }
    return this.ordersService.create(userId, dto, idempotencyKey);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'List all orders (Admin/Manager)' })
  @ApiQuery({ name: 'status', required: false, enum: OrderStatus, description: 'Filter by order status' })
  @ApiStandardErrors()
  findAll(@Query() query: OrderQueryDto) {
    return this.ordersService.findAll(query);
  }

  @Get('my')
  @ApiOperation({ summary: 'List current user\'s orders' })
  @ApiStandardErrors()
  findMyOrders(
    @CurrentUser('sub') userId: number,
    @Query() query: PaginationQueryDto,
  ) {
    return this.ordersService.findByUser(userId, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get order by ID (owner or Admin/Manager)',
    description:
      'Returns 404 — not 403 — when the caller neither owns the order nor is staff, so sequential order ids cannot be probed.',
  })
  @ApiParam({ name: 'id', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() requester: JwtPayload,
  ) {
    return this.ordersService.findOneForRequester(id, requester);
  }

  /**
   * Generate invoice from SNAPSHOT data only.
   * Works even if the product/variant has been deleted.
   */
  @Get(':id/invoice')
  @ApiOperation({
    summary: 'Generate order invoice from snapshot data (owner or Admin/Manager)',
    description:
      'Returns 404 — not 403 — when the caller neither owns the order nor is staff.',
  })
  @ApiParam({ name: 'id', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  getInvoice(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() requester: JwtPayload,
  ) {
    return this.invoiceService.generateInvoice(id, requester);
  }

  @Patch(':id/status')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'Update order status (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderStatusDto,
    @CurrentUser('sub') userId: number,
  ) {
    return this.ordersService.updateStatus(id, dto, userId);
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary: 'Cancel an order (owner or Admin/Manager)',
    description:
      'Returns 403 when the order exists but the caller may not cancel it; a write is actionable for the caller, unlike a read.',
  })
  @ApiParam({ name: 'id', description: 'Order ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { reason: { type: 'string', example: 'Changed my mind' } } } })
  @ApiStandardErrors()
  cancelOrder(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() requester: JwtPayload,
    @Body('reason') reason?: string,
  ) {
    return this.ordersService.cancel(id, requester, reason);
  }
}
