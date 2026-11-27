import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { Notification } from './entities/notification.entity';
import { EmailService } from '../email/email.service';
import { OrdersService } from '../orders/orders.service';
import { QueuesService } from '../queues/queues.service';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    private readonly ordersService: OrdersService,
    private readonly emailService: EmailService,
    @Optional() private readonly queuesService?: QueuesService,
  ) {}

  private async enqueueOrCreateNotification(
    userId: number,
    type: string,
    title: string,
    message: string,
    data?: Record<string, unknown>,
  ): Promise<void> {
    if (this.queuesService?.enabled) {
      const queued = await this.queuesService.enqueueNotification({
        userId,
        type,
        title,
        message,
        data,
      });

      // Feature-gated push dispatch hook (only fires when PUSH_PROVIDER is configured)
      if (process.env.PUSH_PROVIDER) {
        const channel =
          type === 'delivery' || type === 'security' || type === 'promo' ? type : 'order';
        void this.queuesService
          .enqueuePushNotification({
            userId,
            title,
            body: message,
            data,
            channel,
          })
          .catch(() => undefined);
      }

      if (queued) return;
    }
    await this.createNotification(userId, type, title, message, data);
  }

  // ─── Event Listeners ──────────────────────────────────────────

  @OnEvent('order.created')
  async handleOrderCreated(payload: {
    orderId: number;
    orderNumber: string;
    userId: number;
    totalAmount: number;
  }) {
    try {
      this.logger.log(`[Event] order.created: ${payload.orderNumber}`);

      await this.enqueueOrCreateNotification(
        payload.userId,
        'order',
        'Order Placed Successfully',
        `Your order #${payload.orderNumber} has been placed. Total: ৳${payload.totalAmount}`,
        payload,
      );
    } catch (e) {
      this.logger.error(`Failed to handle order.created event: ${e.message}`, e.stack);
    }
  }

  @OnEvent('payment.success')
  async handlePaymentSuccess(payload: {
    orderId: number;
    orderNumber: string;
    transactionId: string;
    amount: number;
  }) {
    try {
      this.logger.log(`[Event] payment.success: ${payload.transactionId}`);
      
      const order = await this.ordersService.findOne(payload.orderId);

      if (order && order.user) {
        await this.enqueueOrCreateNotification(
          order.user.id,
          'payment',
          'Payment Successful',
          `Payment of ৳${payload.amount} for order #${payload.orderNumber} was successful.`,
          payload,
        );
      }
    } catch (e) {
      this.logger.error(`Failed to handle payment.success event: ${e.message}`, e.stack);
    }
  }

  @OnEvent('order.status_changed')
  async handleOrderStatusChanged(payload: {
    orderId: number;
    orderNumber: string;
    fromStatus: string;
    toStatus: string;
  }) {
    try {
      this.logger.log(
        `[Event] order.status_changed: ${payload.orderNumber} ${payload.fromStatus} → ${payload.toStatus}`,
      );

      const order = await this.ordersService.findOne(payload.orderId);

      if (order && order.user) {
        await this.enqueueOrCreateNotification(
          order.user.id,
          'order',
          'Order Status Updated',
          `Your order #${payload.orderNumber} is now ${payload.toStatus}.`,
          payload,
        );
      }
    } catch (e) {
      this.logger.error(`Failed to handle order.status_changed event: ${e.message}`, e.stack);
    }
  }

  @OnEvent('delivery.assigned')
  async handleDeliveryAssigned(payload: {
    deliveryId: number;
    orderId: number;
    agentId: number;
  }) {
    try {
      this.logger.log(`[Event] delivery.assigned: delivery ${payload.deliveryId} to agent ${payload.agentId}`);

      await this.enqueueOrCreateNotification(
        payload.agentId,
        'delivery',
        'New Delivery Assignment',
        `You have been assigned a new delivery for order ID ${payload.orderId}.`,
        payload,
      );
    } catch (e) {
      this.logger.error(`Failed to handle delivery.assigned event: ${e.message}`, e.stack);
    }
  }

  @OnEvent('delivery.status_changed')
  async handleDeliveryStatusChanged(payload: {
    deliveryId: number;
    status: string;
    orderId: number;
  }) {
    try {
      this.logger.log(`[Event] delivery.status_changed: ${payload.status}`);
    } catch (e) {
      this.logger.error(`Failed to handle delivery.status_changed event: ${e.message}`, e.stack);
    }
  }

  @OnEvent('order.cancelled')
  async handleOrderCancelled(payload: {
    orderId: number;
    orderNumber: string;
  }) {
    try {
      this.logger.log(`[Event] order.cancelled: ${payload.orderNumber}`);
      const order = await this.ordersService.findOne(payload.orderId);
      if (order && order.user) {
        await this.enqueueOrCreateNotification(
          order.user.id,
          'order',
          'Order Cancelled',
          `Your order #${payload.orderNumber} has been cancelled.`,
          payload,
        );
      }
    } catch (e) {
      this.logger.error(`Failed to handle order.cancelled event: ${e.message}`, e.stack);
    }
  }

  @OnEvent('inventory.low_stock')
  async handleLowStock(payload: {
    variantId?: number;
    productId?: number;
    warehouseId?: number;
    currentStock: number;
    threshold: number;
  }) {
    try {
      const target = payload.variantId
        ? `Variant ${payload.variantId}`
        : `Product ${payload.productId ?? 'unknown'}`;
      this.logger.warn(
        `[Event] inventory.low_stock: ${target} has ${payload.currentStock} units (threshold: ${payload.threshold})`,
      );
      // In production, notify all admins
    } catch (e) {
      this.logger.error(`Failed to handle inventory.low_stock event: ${e.message}`, e.stack);
    }
  }

  @OnEvent('inventory.updated')
  async handleInventoryUpdated(payload: {
    productId: number;
    action: string;
    quantity: number;
  }) {
    try {
      this.logger.log(
        `[Event] inventory.updated: Product ${payload.productId} - ${payload.action} ${payload.quantity} units`,
      );
    } catch (e) {
      this.logger.error(`Failed to handle inventory.updated event: ${e.message}`, e.stack);
    }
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
