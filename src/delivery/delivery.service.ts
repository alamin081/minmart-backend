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
  ) {}

  async assignAgent(orderId: number, agentId: number): Promise<Delivery> {
    const order = await this.orderRepo.findOne({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');

    const agent = await this.userRepo.findOne({ where: { id: agentId, role: Role.DELIVERY_AGENT } });
    if (!agent) throw new NotFoundException('Delivery agent not found');

    // Check if delivery already exists
    let delivery = await this.deliveryRepo.findOne({ where: { order: { id: orderId } } });

    if (delivery) {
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
    delivery.status = DeliveryStatus.ACCEPTED;
    delivery.accepted_at = new Date();
    return this.deliveryRepo.save(delivery);
  }

  async pickup(deliveryId: number, agentId: number): Promise<Delivery> {
    const delivery = await this.findByIdAndAgent(deliveryId, agentId);
    delivery.status = DeliveryStatus.PICKED_UP;
    delivery.picked_up_at = new Date();

    // Update order status
    delivery.order.status = OrderStatus.OUT_FOR_DELIVERY;
    await this.orderRepo.save(delivery.order);

    this.eventEmitter.emit('delivery.status_changed', {
      deliveryId,
      status: DeliveryStatus.PICKED_UP,
      orderId: delivery.order.id,
    });

    return this.deliveryRepo.save(delivery);
  }

  async deliver(deliveryId: number, agentId: number): Promise<Delivery> {
    const delivery = await this.findByIdAndAgent(deliveryId, agentId);
    delivery.status = DeliveryStatus.DELIVERED;
    delivery.delivered_at = new Date();

    // Update order status
    delivery.order.status = OrderStatus.DELIVERED;
    await this.orderRepo.save(delivery.order);

    this.eventEmitter.emit('delivery.status_changed', {
      deliveryId,
      status: DeliveryStatus.DELIVERED,
      orderId: delivery.order.id,
    });

    return this.deliveryRepo.save(delivery);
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
