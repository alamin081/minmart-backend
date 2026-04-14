import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { Notification } from './entities/notification.entity';
import { EmailService } from '../email/email.service';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    private readonly emailService: EmailService,
  ) {}

  // ─── Event Listeners ──────────────────────────────────────────

  @OnEvent('order.created')
  async handleOrderCreated(payload: {
    orderId: number;
    orderNumber: string;
    userId: number;
    totalAmount: number;
  }) {
    this.logger.log(`[Event] order.created: ${payload.orderNumber}`);

    await this.createNotification(
      payload.userId,
      'order',
      'Order Placed Successfully',
      `Your order #${payload.orderNumber} has been placed. Total: ৳${payload.totalAmount}`,
      payload,
    );
  }

  @OnEvent('payment.success')
  async handlePaymentSuccess(payload: {
    orderId: number;
    orderNumber: string;
    transactionId: string;
    amount: number;
  }) {
    this.logger.log(`[Event] payment.success: ${payload.transactionId}`);
    // Notification will be created when we have the userId from the order
  }

  @OnEvent('order.status_changed')
  async handleOrderStatusChanged(payload: {
    orderId: number;
    orderNumber: string;
    fromStatus: string;
    toStatus: string;
  }) {
    this.logger.log(
      `[Event] order.status_changed: ${payload.orderNumber} ${payload.fromStatus} → ${payload.toStatus}`,
    );
  }

  @OnEvent('delivery.assigned')
  async handleDeliveryAssigned(payload: {
    deliveryId: number;
    orderId: number;
    agentId: number;
  }) {
    this.logger.log(`[Event] delivery.assigned: delivery ${payload.deliveryId} to agent ${payload.agentId}`);

    await this.createNotification(
      payload.agentId,
      'delivery',
      'New Delivery Assignment',
      `You have been assigned a new delivery for order ID ${payload.orderId}.`,
      payload,
    );
  }

  @OnEvent('delivery.status_changed')
  async handleDeliveryStatusChanged(payload: {
    deliveryId: number;
    status: string;
    orderId: number;
  }) {
    this.logger.log(`[Event] delivery.status_changed: ${payload.status}`);
  }

  @OnEvent('inventory.low_stock')
  async handleLowStock(payload: {
    productId: number;
    currentStock: number;
    threshold: number;
  }) {
    this.logger.warn(
      `[Event] inventory.low_stock: Product ${payload.productId} has ${payload.currentStock} units (threshold: ${payload.threshold})`,
    );
    // In production, notify all admins
  }

  @OnEvent('inventory.updated')
  async handleInventoryUpdated(payload: {
    productId: number;
    action: string;
    quantity: number;
  }) {
    this.logger.log(
      `[Event] inventory.updated: Product ${payload.productId} - ${payload.action} ${payload.quantity} units`,
    );
  }

  // ─── CRUD ─────────────────────────────────────────────────────

  async createNotification(
    userId: number,
    type: string,
    title: string,
    message: string,
    data?: any,
  ): Promise<Notification> {
    const notification = this.notificationRepo.create({
      user: { id: userId } as any,
      type,
      title,
      message,
      data,
    });
    return this.notificationRepo.save(notification);
  }

  async getUserNotifications(userId: number, page = 1, limit = 20) {
    const [data, total] = await this.notificationRepo.findAndCount({
      where: { user: { id: userId } },
      order: { created_at: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async markAsRead(notificationId: number, userId: number) {
    await this.notificationRepo.update(
      { id: notificationId, user: { id: userId } },
      { is_read: true },
    );
    return { message: 'Notification marked as read' };
  }

  async markAllAsRead(userId: number) {
    await this.notificationRepo.update(
      { user: { id: userId }, is_read: false },
      { is_read: true },
    );
    return { message: 'All notifications marked as read' };
  }

  async getUnreadCount(userId: number): Promise<number> {
    return this.notificationRepo.count({
      where: { user: { id: userId }, is_read: false },
    });
  }
}
