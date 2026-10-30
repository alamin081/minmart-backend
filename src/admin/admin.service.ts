import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { Product } from '../products/entities/product.entity';
import { Inventory } from '../inventory/entities/inventory.entity';
import { User } from '../users/entities/user.entity';
import { OrderStatus } from '../common/enums/order-status.enum';
import { dhakaTodayRangeUtc, DHAKA_TIMEZONE } from '../common/helpers/timezone.helper';
import { TodayOrdersSummary } from './interfaces/today-orders-summary.interface';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Inventory)
    private readonly inventoryRepo: Repository<Inventory>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async getSalesAnalytics(period: 'daily' | 'weekly' | 'monthly' = 'monthly') {
    let interval: string;
    switch (period) {
      case 'daily': interval = '1 day'; break;
      case 'weekly': interval = '7 days'; break;
      default: interval = '30 days'; break;
    }

    const result = await this.orderRepo
      .createQueryBuilder('order')
      .select("DATE_TRUNC('day', order.created_at)", 'date')
      .addSelect('COUNT(order.id)', 'total_orders')
      .addSelect('SUM(order.final_amount)', 'revenue')
      .where(`order.created_at >= NOW() - INTERVAL '${interval}'`)
      .andWhere('order.status != :cancelled', { cancelled: OrderStatus.CANCELLED })
      .groupBy("DATE_TRUNC('day', order.created_at)")
      .orderBy("DATE_TRUNC('day', order.created_at)", 'ASC')
      .getRawMany();

    return result;
  }

  async getRevenueReport() {
    const totalRevenue = await this.orderRepo
      .createQueryBuilder('order')
      .select('SUM(order.final_amount)', 'total')
      .where('order.status = :delivered', { delivered: OrderStatus.DELIVERED })
      .getRawOne();

    const pendingRevenue = await this.orderRepo
      .createQueryBuilder('order')
      .select('SUM(order.final_amount)', 'total')
      .where('order.status NOT IN (:...statuses)', {
        statuses: [OrderStatus.CANCELLED, OrderStatus.DELIVERED],
      })
      .getRawOne();

    const totalOrders = await this.orderRepo.count();
    const totalUsers = await this.userRepo.count();
    const totalProducts = await this.productRepo.count();

    return {
      total_revenue: Number(totalRevenue?.total || 0),
      pending_revenue: Number(pendingRevenue?.total || 0),
      total_orders: totalOrders,
      total_users: totalUsers,
      total_products: totalProducts,
    };
  }

  /**
   * Orders placed during the current Asia/Dhaka calendar day.
   *
   * The business day is Dhaka's, but orders.created_at stores UTC, so
   * the day boundary is resolved to a UTC instant range here and the
   * column is compared directly. The frontend must not recompute this
   * boundary: it would disagree with these numbers for the six hours
   * either side of midnight.
   *
   * Revenue excludes CANCELLED orders, matching getRevenueReport().
   */
  async getTodayOrders(): Promise<TodayOrdersSummary> {
    const { from, to } = dhakaTodayRangeUtc();

    const totals = await this.orderRepo
      .createQueryBuilder('order')
      .select('COUNT(order.id)', 'count')
      .where('order.created_at >= :from', { from })
      .andWhere('order.created_at < :to', { to })
      .getRawOne<{ count: string }>();

    const revenue = await this.orderRepo
      .createQueryBuilder('order')
      .select('COALESCE(SUM(order.final_amount), 0)', 'total')
      .where('order.created_at >= :from', { from })
      .andWhere('order.created_at < :to', { to })
      .andWhere('order.status != :cancelled', { cancelled: OrderStatus.CANCELLED })
      .getRawOne<{ total: string }>();

    return {
      timezone: DHAKA_TIMEZONE,
      date: from.toISOString(),
      range_start: from.toISOString(),
      range_end: to.toISOString(),
      total_orders: Number(totals?.count ?? 0),
      total_revenue: Number(revenue?.total ?? 0),
    };
  }

  async getOrderOverview() {
    const result = await this.orderRepo
      .createQueryBuilder('order')
      .select('order.status', 'status')
      .addSelect('COUNT(order.id)', 'count')
      .groupBy('order.status')
      .getRawMany();

    return result;
  }

  async getLowStockAlerts(threshold = 10) {
    const lowStock = await this.inventoryRepo
      .createQueryBuilder('inventory')
      .leftJoinAndSelect('inventory.product', 'product')
      .where('inventory.stock - inventory.reserved_stock <= :threshold', { threshold })
      .andWhere('inventory.stock - inventory.reserved_stock >= 0')
      .orderBy('inventory.stock - inventory.reserved_stock', 'ASC')
      .getMany();

    return lowStock.map((inv) => ({
      product_id: inv.product.id,
      product_name: inv.product.name,
      current_stock: inv.stock,
      reserved: inv.reserved_stock,
      available: inv.stock - inv.reserved_stock,
      status: inv.status,
    }));
  }

  async getTopProducts(limit = 10) {
    const result = await this.orderRepo
      .createQueryBuilder('order')
      .innerJoin('order.items', 'item')
      .innerJoin('item.product', 'product')
      .select('product.id', 'product_id')
      .addSelect('product.name', 'product_name')
      .addSelect('SUM(item.quantity)', 'total_sold')
      .addSelect('SUM(item.total_price)', 'total_revenue')
      .where('order.status != :cancelled', { cancelled: OrderStatus.CANCELLED })
      .groupBy('product.id')
      .addGroupBy('product.name')
      .orderBy('total_sold', 'DESC')
      .limit(limit)
      .getRawMany();

    return result;
  }
}
