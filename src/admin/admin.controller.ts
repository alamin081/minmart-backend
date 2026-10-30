import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { AdminService } from './admin.service';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Controller('admin/analytics')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('sales')
  @ApiOperation({ summary: 'Get sales analytics by period (Admin)' })
  @ApiQuery({ name: 'period', enum: ['daily', 'weekly', 'monthly'], description: 'Analytics period' })
  @ApiStandardErrors()
  getSalesAnalytics(@Query('period') period: 'daily' | 'weekly' | 'monthly') {
    return this.adminService.getSalesAnalytics(period);
  }

  @Get('revenue')
  @ApiOperation({ summary: 'Get revenue report (Admin)' })
  @ApiStandardErrors()
  getRevenueReport() {
    return this.adminService.getRevenueReport();
  }

  @Get('orders')
  @ApiOperation({ summary: 'Get order overview statistics (Admin)' })
  @ApiStandardErrors()
  getOrderOverview() {
    return this.adminService.getOrderOverview();
  }

  @Get('orders/today')
  @ApiOperation({
    summary: "Orders placed today, in the Asia/Dhaka business day (Admin)",
    description:
      'The day boundary is computed server-side from Asia/Dhaka and applied to the UTC created_at column. Revenue excludes CANCELLED orders.',
  })
  @ApiStandardErrors()
  getTodayOrders() {
    return this.adminService.getTodayOrders();
  }

  @Get('low-stock')
  @ApiOperation({ summary: 'Get low stock alerts (Admin)' })
  @ApiQuery({ name: 'threshold', required: false, example: 10, description: 'Stock threshold' })
  @ApiStandardErrors()
  getLowStockAlerts(@Query('threshold') threshold = 10) {
    return this.adminService.getLowStockAlerts(+threshold);
  }

  @Get('top-products')
  @ApiOperation({ summary: 'Get top selling products (Admin)' })
  @ApiQuery({ name: 'limit', required: false, example: 10, description: 'Number of products to return' })
  @ApiStandardErrors()
  getTopProducts(@Query('limit') limit = 10) {
    return this.adminService.getTopProducts(+limit);
  }
}
