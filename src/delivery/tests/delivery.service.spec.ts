import { BadRequestException } from '@nestjs/common';
import { DeliveryService } from '../delivery.service';
import { DeliveryStatus } from '../../common/enums/delivery-status.enum';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { Role } from '../../common/enums/role.enum';

describe('DeliveryService — Bug 3 Lifecycle Consistency Regression Suite', () => {
  function createHarness() {
    const deliveryRepo = {
      findOne: jest.fn(),
      create: jest.fn((data) => ({ id: 1, ...data })),
      save: jest.fn(async (entity) => entity),
      find: jest.fn(),
    };
    const orderRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (entity) => entity),
    };
    const userRepo = {
      findOne: jest.fn(),
    };
    const eventEmitter = { emit: jest.fn() };
    const ordersService = {
      updateStatus: jest.fn(),
    };

    const service = new DeliveryService(
      deliveryRepo as never,
      orderRepo as never,
      userRepo as never,
      eventEmitter as never,
      ordersService as never,
    );

    return { service, deliveryRepo, orderRepo, userRepo, eventEmitter, ordersService };
  }

  it('delegates pickup() to OrdersService.updateStatus(OUT_FOR_DELIVERY) and does NOT bypass via orderRepo.save', async () => {
    const h = createHarness();
    const delivery = {
      id: 11,
      status: DeliveryStatus.ACCEPTED,
      order: { id: 50, status: OrderStatus.PROCESSING },
    };
    h.deliveryRepo.findOne.mockResolvedValue(delivery);
    h.ordersService.updateStatus.mockResolvedValue({
      id: 50,
      status: OrderStatus.OUT_FOR_DELIVERY,
    });

    const saved = await h.service.pickup(11, 300);

    expect(h.ordersService.updateStatus).toHaveBeenCalledWith(
      50,
      { status: OrderStatus.OUT_FOR_DELIVERY, note: 'Picked up by delivery agent' },
      300,
    );
    expect(h.orderRepo.save).not.toHaveBeenCalled();
    expect(saved.status).toBe(DeliveryStatus.PICKED_UP);
    expect(saved.order.status).toBe(OrderStatus.OUT_FOR_DELIVERY);
  });

  it('refuses pickup() on a CANCELLED order and leaves delivery untouched when OrdersService rejects transition', async () => {
    const h = createHarness();
    h.deliveryRepo.findOne.mockResolvedValue({
      id: 12,
      status: DeliveryStatus.ACCEPTED,
      order: { id: 51, status: OrderStatus.CANCELLED },
    });
    h.ordersService.updateStatus.mockRejectedValue(
      new BadRequestException('Cannot transition from CANCELLED to OUT_FOR_DELIVERY'),
    );

    await expect(h.service.pickup(12, 300)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.deliveryRepo.save).not.toHaveBeenCalled();
    expect(h.orderRepo.save).not.toHaveBeenCalled();
  });

  it('delegates deliver() to OrdersService.updateStatus(DELIVERED) so stock confirmation and history run', async () => {
    const h = createHarness();
    h.deliveryRepo.findOne.mockResolvedValue({
      id: 13,
      status: DeliveryStatus.PICKED_UP,
      order: { id: 52, status: OrderStatus.OUT_FOR_DELIVERY },
    });
    h.ordersService.updateStatus.mockResolvedValue({
      id: 52,
      status: OrderStatus.DELIVERED,
    });

    const saved = await h.service.deliver(13, 300);

    expect(h.ordersService.updateStatus).toHaveBeenCalledWith(
      52,
      { status: OrderStatus.DELIVERED, note: 'Delivered by delivery agent' },
      300,
    );
    expect(h.orderRepo.save).not.toHaveBeenCalled();
    expect(saved.status).toBe(DeliveryStatus.DELIVERED);
    expect(saved.order.status).toBe(OrderStatus.DELIVERED);
  });

  it('refuses deliver() if delivery has not been picked up yet', async () => {
    const h = createHarness();
    h.deliveryRepo.findOne.mockResolvedValue({
      id: 14,
      status: DeliveryStatus.ACCEPTED,
      order: { id: 53, status: OrderStatus.PROCESSING },
    });

    await expect(h.service.deliver(14, 300)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.ordersService.updateStatus).not.toHaveBeenCalled();
    expect(h.deliveryRepo.save).not.toHaveBeenCalled();
  });

  it('refuses assignAgent() for a CANCELLED or DELIVERED order', async () => {
    const h = createHarness();
    h.orderRepo.findOne.mockResolvedValue({ id: 54, status: OrderStatus.CANCELLED });
    h.userRepo.findOne.mockResolvedValue({ id: 300, role: Role.DELIVERY_AGENT });

    await expect(h.service.assignAgent(54, 300)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.deliveryRepo.save).not.toHaveBeenCalled();
  });
});
