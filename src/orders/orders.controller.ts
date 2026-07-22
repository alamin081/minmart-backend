import {
  Controller, Get, Post, Patch, Body, Param,
  Query, ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiBody } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { InvoiceService } from './invoice.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { OrderStatus } from '../common/enums/order-status.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Orders')
@ApiBearerAuth('access-token')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly invoiceService: InvoiceService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a new order' })
  @ApiStandardErrors()
  create(
    @CurrentUser('sub') userId: number,
    @Body() dto: CreateOrderDto,
  ) {
    return this.ordersService.create(userId, dto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'List all orders (Admin/Manager)' })
  @ApiQuery({ name: 'status', required: false, enum: OrderStatus, description: 'Filter by order status' })
  @ApiStandardErrors()
  findAll(@Query() query: PaginationQueryDto & { status?: OrderStatus }) {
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
  @ApiOperation({ summary: 'Get order by ID' })
  @ApiParam({ name: 'id', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.ordersService.findOne(id);
  }

  /**
   * Generate invoice from SNAPSHOT data only.
   * Works even if the product/variant has been deleted.
   */
  @Get(':id/invoice')
  @ApiOperation({ summary: 'Generate order invoice from snapshot data' })
  @ApiParam({ name: 'id', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  getInvoice(@Param('id', ParseIntPipe) id: number) {
    return this.invoiceService.generateInvoice(id);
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
  @ApiOperation({ summary: 'Cancel an order' })
  @ApiParam({ name: 'id', description: 'Order ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { reason: { type: 'string', example: 'Changed my mind' } } } })
  @ApiStandardErrors()
  cancelOrder(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
    @Body('reason') reason?: string,
  ) {
    return this.ordersService.cancel(id, userId, reason);
  }
}
