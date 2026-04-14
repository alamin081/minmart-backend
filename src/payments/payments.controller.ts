import { Controller, Post, Get, Param, Body, ParseIntPipe } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('initiate/:orderId')
  initiatePayment(
    @Param('orderId', ParseIntPipe) orderId: number,
    @CurrentUser('sub') userId: number,
  ) {
    return this.paymentsService.initiatePayment(orderId, userId);
  }

  @Public()
  @Post('success')
  handleSuccess(@Body() body: any) {
    return this.paymentsService.handleSuccess(body);
  }

  @Public()
  @Post('fail')
  handleFailure(@Body() body: any) {
    return this.paymentsService.handleFailure(body);
  }

  @Public()
  @Post('cancel')
  handleCancel(@Body() body: any) {
    return this.paymentsService.handleCancel(body);
  }

  @Public()
  @Post('ipn')
  handleIPN(@Body() body: any) {
    return this.paymentsService.handleSuccess(body);
  }

  @Get('order/:orderId')
  getByOrderId(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.paymentsService.getByOrderId(orderId);
  }
}
