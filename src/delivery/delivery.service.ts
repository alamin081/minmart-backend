import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Delivery } from './entities/delivery.entity';
import { Order } from '../orders/entities/order.entity';
import { User } from '../users/entities/user.entity';
import { DeliveryStatus } from '../common/enums/delivery-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { Role } from '../common/enums/role.enum';
import { OrdersService } from '../orders/orders.service';

@Injectable()
export class DeliveryService {
  constructor(
    @InjectRepository(Delivery)
    private readonly deliveryRepo: Repository<Delivery>,
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly eventEmitter: EventEmitter2,
    private readonly ordersService: OrdersService,
  ) {}

  async assignAgent(orderId: number, agentId: number): Promise<Delivery> {
    const order = await this.orderRepo.findOne({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.DELIVERED) {
      throw new BadRequestException(`Cannot assign delivery agent to a ${order.status} order`);
    }

    const agent = await this.userRepo.findOne({ where: { id: agentId, role: Role.DELIVERY_AGENT } });
    if (!agent) throw new NotFoundException('Delivery agent not found');

    // Check if delivery already exists
    let delivery = await this.deliveryRepo.findOne({ where: { order: { id: orderId } } });

    if (delivery) {
      if (delivery.status === DeliveryStatus.DELIVERED) {
        throw new BadRequestException('Cannot reassign an already delivered order');
      }
      delivery.agent = agent;
      delivery.status = DeliveryStatus.ASSIGNED;
      delivery.assigned_at = new Date();
    } else {
      delivery = this.deliveryRepo.create({
        order,
        agent,
        status: DeliveryStatus.ASSIGNED,
        assigned_at: new Date(),
      });
    }

    const saved = await this.deliveryRepo.save(delivery);

    this.eventEmitter.emit('delivery.assigned', {
      deliveryId: saved.id,
      orderId,
      agentId,
    });

    return saved;
  }

  async accept(deliveryId: number, agentId: number): Promise<Delivery> {
    const delivery = await this.findByIdAndAgent(deliveryId, agentId);
    if (delivery.status !== DeliveryStatus.ASSIGNED) {
      throw new BadRequestException(`Delivery cannot be accepted from ${delivery.status} status`);
    }
    if (
      delivery.order.status === OrderStatus.CANCELLED ||
      delivery.order.status === OrderStatus.DELIVERED
    ) {
      throw new BadRequestException(`Cannot accept delivery for a ${delivery.order.status} order`);
    }
    delivery.status = DeliveryStatus.ACCEPTED;
    delivery.accepted_at = new Date();
    return this.deliveryRepo.save(delivery);
  }

  async pickup(deliveryId: number, agentId: number): Promise<Delivery> {
    const delivery = await this.findByIdAndAgent(deliveryId, agentId);
    if (
      delivery.status !== DeliveryStatus.ASSIGNED &&
      delivery.status !== DeliveryStatus.ACCEPTED
    ) {
      throw new BadRequestException(`Delivery cannot be picked up from ${delivery.status} status`);
    }

    // Delegate to OrdersService so ORDER_STATUS_TRANSITIONS, OrderStatusHistory,
    // and order.status_changed events are strictly enforced.
    const updatedOrder = await this.ordersService.updateStatus(
      delivery.order.id,
      { status: OrderStatus.OUT_FOR_DELIVERY, note: 'Picked up by delivery agent' },
      agentId,
    );

    delivery.order = updatedOrder;
    delivery.status = DeliveryStatus.PICKED_UP;
    delivery.picked_up_at = new Date();
    const saved = await this.deliveryRepo.save(delivery);

    this.eventEmitter.emit('delivery.status_changed', {
      deliveryId,
      status: DeliveryStatus.PICKED_UP,
      orderId: updatedOrder.id,
    });

    return saved;
  }

  async deliver(deliveryId: number, agentId: number): Promise<Delivery> {
    const delivery = await this.findByIdAndAgent(deliveryId, agentId);
    if (
      delivery.status !== DeliveryStatus.PICKED_UP &&
      delivery.status !== DeliveryStatus.IN_TRANSIT
    ) {
      throw new BadRequestException(`Delivery cannot be completed from ${delivery.status} status`);
    }

    // Delegate to OrdersService so ORDER_STATUS_TRANSITIONS (OUT_FOR_DELIVERY -> DELIVERED),
    // OrderStatusHistory, order.status_changed, and inventoryService.confirmVariantStock()
    // all execute consistently.
    const updatedOrder = await this.ordersService.updateStatus(
      delivery.order.id,
      { status: OrderStatus.DELIVERED, note: 'Delivered by delivery agent' },
      agentId,
    );

    delivery.order = updatedOrder;
    delivery.status = DeliveryStatus.DELIVERED;
    delivery.delivered_at = new Date();
    const saved = await this.deliveryRepo.save(delivery);

    this.eventEmitter.emit('delivery.status_changed', {
      deliveryId,
      status: DeliveryStatus.DELIVERED,
      orderId: updatedOrder.id,
    });

    return saved;
  }

  async getMyDeliveries(agentId: number): Promise<Delivery[]> {
    return this.deliveryRepo.find({
      where: { agent: { id: agentId } },
      relations: ['order', 'order.items'],
      order: { created_at: 'DESC' },
    });
  }

  async getByOrderId(orderId: number): Promise<Delivery> {
    const delivery = await this.deliveryRepo.findOne({
      where: { order: { id: orderId } },
      relations: ['agent', 'order'],
    });
    if (!delivery) throw new NotFoundException('Delivery not found');
    return delivery;
  }

  private async findByIdAndAgent(deliveryId: number, agentId: number): Promise<Delivery> {
    const delivery = await this.deliveryRepo.findOne({
      where: { id: deliveryId, agent: { id: agentId } },
      relations: ['order'],
    });
    if (!delivery) throw new NotFoundException('Delivery not found or not assigned to you');
    return delivery;
  }
}
