import { Controller, Post, Get, Param, Body, ParseIntPipe } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { PaymentsService } from './payments.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { ApiStandardErrors } from '../common/swagger';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { SslCommerzCallbackBody } from './interfaces/sslcommerz-callback.interface';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('initiate/:orderId')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Initiate SSLCommerz payment for an order' })
  @ApiParam({ name: 'orderId', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  initiatePayment(
    @Param('orderId', ParseIntPipe) orderId: number,
    @CurrentUser('sub') userId: number,
  ) {
    return this.paymentsService.initiatePayment(orderId, userId);
  }

  @Public()
  @Post('success')
  @ApiOperation({ summary: 'SSLCommerz success callback', description: 'Called by SSLCommerz server-to-server. Not user-authenticated.' })
  handleSuccess(@Body() body: SslCommerzCallbackBody) {
    return this.paymentsService.handleSuccess(body);
  }

  @Public()
  @Post('fail')
  @ApiOperation({ summary: 'SSLCommerz failure callback', description: 'Called by SSLCommerz server-to-server. Not user-authenticated.' })
  handleFailure(@Body() body: SslCommerzCallbackBody) {
    return this.paymentsService.handleFailure(body);
  }

  @Public()
  @Post('cancel')
  @ApiOperation({ summary: 'SSLCommerz cancellation callback', description: 'Called by SSLCommerz server-to-server. Not user-authenticated.' })
  handleCancel(@Body() body: SslCommerzCallbackBody) {
    return this.paymentsService.handleCancel(body);
  }

  @Public()
  @Post('ipn')
  @ApiOperation({ summary: 'SSLCommerz IPN (Instant Payment Notification)', description: 'Server-to-server callback for payment verification. Not user-authenticated.' })
  handleIPN(@Body() body: SslCommerzCallbackBody) {
    return this.paymentsService.handleSuccess(body);
  }

  @Get('order/:orderId')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get payment details by order ID (owner or Admin/Manager)',
    description:
      'Returns 404 — not 403 — when the caller neither owns the order nor is staff, so order ids cannot be probed.',
  })
  @ApiParam({ name: 'orderId', description: 'Order ID', example: 1 })
  @ApiStandardErrors()
  getByOrderId(
    @Param('orderId', ParseIntPipe) orderId: number,
    @CurrentUser() requester: JwtPayload,
  ) {
    return this.paymentsService.getByOrderId(orderId, requester);
  }
}
