import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AdminService } from './admin.service';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('admin/analytics')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('sales')
  getSalesAnalytics(@Query('period') period: 'daily' | 'weekly' | 'monthly') {
    return this.adminService.getSalesAnalytics(period);
  }

  @Get('revenue')
  getRevenueReport() {
    return this.adminService.getRevenueReport();
  }

  @Get('orders')
  getOrderOverview() {
    return this.adminService.getOrderOverview();
  }

  @Get('low-stock')
  getLowStockAlerts(@Query('threshold') threshold = 10) {
    return this.adminService.getLowStockAlerts(+threshold);
  }

  @Get('top-products')
  getTopProducts(@Query('limit') limit = 10) {
    return this.adminService.getTopProducts(+limit);
  }
}
