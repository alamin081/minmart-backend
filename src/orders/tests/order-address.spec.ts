import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrdersService } from '../orders.service';
import { InvoiceService } from '../invoice.service';
import { CreateOrderDto } from '../dto/create-order.dto';
import { CreateUserAddressDto } from '../../user-addresses/dto/create-user-address.dto';
import { UserAddress } from '../../user-addresses/entities/user-address.entity';
import { Order } from '../entities/order.entity';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { Role } from '../../common/enums/role.enum';

describe('Order Delivery Address — Validation, Ownership, Snapshot & Invoice', () => {
  const baseProduct = {
    id: 10,
    name: 'Miniket Rice',
    slug: 'miniket-rice',
    status: 'ACTIVE',
    images: [{ id: 1, image_url: 'https://cdn.example.com/rice.jpg', sort_order: 0 }],
  };

  const baseVariant = {
    id: 20,
    sku: 'RICE-5KG',
    name: '5 kg',
    price: 450,
    compare_at_price: 500,
    unit: 'kg',
    quantity: 5,
    attribute_values: [],
  };

  function createHarness() {
    const savedOrders: Order[] = [];
    const orderRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (entity) => entity),
    };
    const inventoryService = {
      reserveVariantStock: jest.fn(async () => undefined),
      confirmVariantStock: jest.fn(async () => undefined),
      releaseVariantStock: jest.fn(async () => undefined),
    };
    const eventEmitter = { emit: jest.fn() };
    const couponsService = {
      validate: jest.fn(),
      recordUsage: jest.fn(async () => undefined),
    };
    const manager = {
      findOne: jest.fn(),
      create: jest.fn((_entity, data) => ({ ...data })),
      save: jest.fn(async (_entity, data) => {
        const persisted = { id: 700 + savedOrders.length, created_at: new Date('2026-11-27T08:00:00Z'), ...data };
        if (_entity === Order) {
          savedOrders.push(persisted as Order);
        }
        return persisted;
      }),
    };
    const queryRunner = {
      connect: jest.fn(async () => undefined),
      startTransaction: jest.fn(async () => undefined),
      commitTransaction: jest.fn(async () => undefined),
      rollbackTransaction: jest.fn(async () => undefined),
      release: jest.fn(async () => undefined),
      manager,
    };
    const dataSource = {
      createQueryRunner: jest.fn(() => queryRunner),
    };

    const ordersService = new OrdersService(
      orderRepo as never,
      {} as never,
      { create: jest.fn((d) => d), save: jest.fn(async (d) => d) } as never,
      {} as never,
      {} as never,
      {} as never,
      inventoryService as never,
      eventEmitter as never,
      couponsService as never,
      dataSource as never,
    );

    const invoiceService = new InvoiceService(orderRepo as never);

    return {
      ordersService,
      invoiceService,
      orderRepo,
      inventoryService,
      manager,
      queryRunner,
      savedOrders,
    };
  }

  describe('DTO validation (CreateOrderDto & CreateUserAddressDto)', () => {
    it('rejects empty or whitespace-only shipping_address when address_id is not set', async () => {
      const dto = plainToInstance(CreateOrderDto, {
        items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
        shipping_address: '    ',
        shipping_phone: '01712345678',
      });

      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'shipping_address')).toBe(true);
    });

    it('rejects invalid phone numbers on CreateOrderDto', async () => {
      for (const badPhone of ['', '12345', '01212345678', 'not-a-phone', '0171234567']) {
        const dto = plainToInstance(CreateOrderDto, {
          items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
          shipping_address: 'House 12, Road 5, Dhanmondi, Dhaka',
          shipping_phone: badPhone,
        });

        const errors = await validate(dto);
        expect(errors.some((e) => e.property === 'shipping_phone')).toBe(true);
      }
    });

    it('accepts valid Bangladeshi delivery address and phone on CreateOrderDto', async () => {
      const dto = plainToInstance(CreateOrderDto, {
        items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
        shipping_name: 'Nusrat Jahan',
        shipping_address: 'House 22, Road 7, Uttara Sector 4',
        shipping_area: 'Uttara',
        shipping_city: 'Dhaka',
        shipping_phone: '01819223344',
        shipping_email: 'nusrat@example.com',
      });

      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('allows omitting shipping_address and shipping_phone when address_id is provided', async () => {
      const dto = plainToInstance(CreateOrderDto, {
        items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
        address_id: 42,
      });

      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rejects invalid phone and empty address_line1 on CreateUserAddressDto', async () => {
      const dto = plainToInstance(CreateUserAddressDto, {
        address_line1: '   ',
        phone: '99999',
      });

      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'address_line1')).toBe(true);
      expect(errors.some((e) => e.property === 'phone')).toBe(true);
    });
  });

  describe('OrdersService.create() delivery address handling', () => {
    it('saves customer new address (name, street, area, city) and phone into the Order snapshot', async () => {
      const h = createHarness();
      h.manager.findOne
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(baseVariant);

      const saved = await h.ordersService.create(7, {
        items: [{ product_id: 10, variant_id: 20, quantity: 2 }],
        shipping_name: 'Karim Uddin',
        shipping_address: 'Flat 4B, House 18, Road 9/A',
        shipping_area: 'Dhanmondi',
        shipping_city: 'Dhaka',
        shipping_phone: '01711223344',
        shipping_email: 'karim@example.com',
        payment_method: 'COD',
      });

      expect(saved.shipping_address).toBe(
        'Karim Uddin, Flat 4B, House 18, Road 9/A, Dhanmondi, Dhaka',
      );
      expect(saved.shipping_phone).toBe('01711223344');
      expect(saved.shipping_email).toBe('karim@example.com');
    });

    it('keeps two customers orders isolated with their own distinct addresses', async () => {
      const h = createHarness();
      h.manager.findOne
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(baseVariant)
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(baseVariant);

      const orderA = await h.ordersService.create(101, {
        items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
        shipping_address: 'House 5, Banani Block C, Dhaka',
        shipping_phone: '01710000001',
      });

      const orderB = await h.ordersService.create(202, {
        items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
        shipping_address: 'Plot 88, Agrabad C/A, Chattogram',
        shipping_phone: '01810000002',
      });

      expect(orderA.shipping_address).toBe('House 5, Banani Block C, Dhaka');
      expect(orderB.shipping_address).toBe('Plot 88, Agrabad C/A, Chattogram');
      expect(orderA.shipping_address).not.toBe(orderB.shipping_address);
    });

    it('resolves saved address_id owned by the authenticated customer and stores immutable snapshot', async () => {
      const h = createHarness();
      const savedAddress: Partial<UserAddress> = {
        id: 55,
        label: 'Home',
        full_name: 'Farhana Rahman',
        phone: '01911223344',
        address_line1: 'House 14, Road 3, Block D',
        address_line2: 'Floor 5',
        area: 'Bashundhara R/A',
        city: 'Dhaka',
        postal_code: '1229',
      };

      h.manager.findOne
        .mockResolvedValueOnce(savedAddress) // UserAddress lookup
        .mockResolvedValueOnce(baseProduct)
        .mockResolvedValueOnce(baseVariant);

      const order = await h.ordersService.create(7, {
        items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
        address_id: 55,
      });

      expect(h.manager.findOne).toHaveBeenNthCalledWith(1, UserAddress, {
        where: { id: 55, user: { id: 7 } },
      });
      expect(order.shipping_address).toBe(
        'Farhana Rahman, House 14, Road 3, Block D, Floor 5, Bashundhara R/A, Dhaka, 1229',
      );
      expect(order.shipping_phone).toBe('01911223344');

      // Mutating the saved UserAddress later must NOT affect the persisted order snapshot
      savedAddress.address_line1 = 'Completely Different New Address 999';
      savedAddress.phone = '01600000000';
      expect(order.shipping_address).toBe(
        'Farhana Rahman, House 14, Road 3, Block D, Floor 5, Bashundhara R/A, Dhaka, 1229',
      );
      expect(order.shipping_phone).toBe('01911223344');
    });

    it('blocks using another customer saved address_id with 404 and does NOT reserve stock', async () => {
      const h = createHarness();
      // Scoped query { id: 99, user: { id: 7 } } returns null when address belongs to user 8
      h.manager.findOne.mockResolvedValueOnce(null);

      await expect(
        h.ordersService.create(7, {
          items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
          address_id: 99,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(h.manager.findOne).toHaveBeenCalledWith(UserAddress, {
        where: { id: 99, user: { id: 7 } },
      });
      expect(h.inventoryService.reserveVariantStock).not.toHaveBeenCalled();
      expect(h.queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
    });

    it('rejects empty address and invalid phone directly in OrdersService without reserving stock', async () => {
      const h = createHarness();

      await expect(
        h.ordersService.create(7, {
          items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
          shipping_address: '   ',
          shipping_phone: '01712345678',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        h.ordersService.create(7, {
          items: [{ product_id: 10, variant_id: 20, quantity: 1 }],
          shipping_address: 'House 10, Road 2, Mirpur, Dhaka',
          shipping_phone: '01200000000',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(h.inventoryService.reserveVariantStock).not.toHaveBeenCalled();
    });
  });

  describe('InvoiceService.generateInvoice() address snapshot', () => {
    it('returns the exact order shipping address and phone snapshot on the invoice', async () => {
      const h = createHarness();
      h.orderRepo.findOne.mockResolvedValue({
        id: 700,
        order_number: 'MM-INV-1',
        status: OrderStatus.PENDING,
        created_at: new Date('2026-11-27T08:00:00Z'),
        user: { id: 7, full_name: 'Farhana Rahman', email: 'farhana@example.com', phone: '01911223344' },
        shipping_address: 'Farhana Rahman, House 14, Road 3, Bashundhara R/A, Dhaka',
        shipping_phone: '01911223344',
        shipping_email: 'farhana@example.com',
        total_amount: 900,
        discount_amount: 0,
        delivery_charge: 0,
        final_amount: 900,
        payment_method: 'COD',
        coupon_code: null,
        notes: 'Ring bell twice',
        items: [
          {
            product_name: 'Miniket Rice',
            product_slug: 'miniket-rice',
            product_image_url: null,
            variant_name: '5 kg',
            variant_sku: 'RICE-5KG',
            variant_unit: 'kg',
            variant_quantity: 5,
            variant_attributes: [],
            quantity: 2,
            unit_price: 450,
            compare_at_price: 500,
            discount_applied: 100,
            tax_amount: 0,
            total_price: 900,
          },
        ],
      });

      const invoice = await h.invoiceService.generateInvoice(700, {
        sub: 7,
        role: Role.USER,
        phone: '01911223344',
      } as never);

      expect(invoice.shipping).toEqual({
        address: 'Farhana Rahman, House 14, Road 3, Bashundhara R/A, Dhaka',
        phone: '01911223344',
        email: 'farhana@example.com',
      });
    });
  });
});
