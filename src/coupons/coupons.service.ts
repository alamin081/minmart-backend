import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Coupon } from './entities/coupon.entity';
import { CouponUsage } from './entities/coupon-usage.entity';
import { UserSegment } from '../users/entities/user-segment.entity';
import { CreateCouponDto } from './dto/create-coupon.dto';
import { ValidateCouponDto } from './dto/validate-coupon.dto';

@Injectable()
export class CouponsService {
  constructor(
    @InjectRepository(Coupon)
    private readonly couponRepo: Repository<Coupon>,
    @InjectRepository(CouponUsage)
    private readonly couponUsageRepo: Repository<CouponUsage>,
    @InjectRepository(UserSegment)
    private readonly segmentRepo: Repository<UserSegment>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async create(dto: CreateCouponDto): Promise<Coupon> {
    const existing = await this.couponRepo.findOne({ where: { code: dto.code.toUpperCase() } });
    if (existing) {
      throw new BadRequestException('Coupon code already exists');
    }

    const coupon = this.couponRepo.create({
      ...dto,
      code: dto.code.toUpperCase(),
    });
    return this.couponRepo.save(coupon);
  }

  async findAll(): Promise<Coupon[]> {
    return this.couponRepo.find({ order: { created_at: 'DESC' } });
  }

  async findOne(id: number): Promise<Coupon> {
    const coupon = await this.couponRepo.findOne({ where: { id } });
    if (!coupon) throw new NotFoundException('Coupon not found');
    return coupon;
  }

  async update(id: number, dto: Partial<CreateCouponDto>): Promise<Coupon> {
    const coupon = await this.findOne(id);
    Object.assign(coupon, dto);
    if (dto.code) coupon.code = dto.code.toUpperCase();
    return this.couponRepo.save(coupon);
  }

  async remove(id: number, userId?: number): Promise<void> {
    const coupon = await this.couponRepo.findOne({ where: { id } });
    if (!coupon) throw new NotFoundException('Coupon not found');
    if (userId) {
      coupon.deleted_by = userId;
    }
    await this.couponRepo.softRemove(coupon);
  }

  async restore(id: number): Promise<Coupon> {
    const result = await this.couponRepo.restore(id);
    if (result.affected === 0) throw new NotFoundException('Coupon not found');
    this.eventEmitter.emit('coupon.restored', { couponId: id });
    return this.findOne(id);
  }

  /**
   * Validate coupon for a user and order amount
   */
  async validate(userId: number, dto: ValidateCouponDto) {
    const coupon = await this.couponRepo.findOne({
      where: { code: dto.code.toUpperCase(), is_active: true },
    });

    if (!coupon) {
      throw new BadRequestException('Invalid coupon code');
    }

    const now = new Date();

    // Check validity period
    if (now < new Date(coupon.valid_from) || now > new Date(coupon.valid_until)) {
      throw new BadRequestException('Coupon has expired or is not yet active');
    }

    // Check global usage limit
    if (coupon.usage_limit && coupon.used_count >= coupon.usage_limit) {
      throw new BadRequestException('Coupon usage limit reached');
    }

    // Check minimum order amount
    if (dto.order_amount < Number(coupon.min_order_amount)) {
      throw new BadRequestException(
        `Minimum order amount is ৳${coupon.min_order_amount}`,
      );
    }

    // Check per-user usage limit
    const userUsageCount = await this.couponUsageRepo.count({
      where: { coupon: { id: coupon.id }, user: { id: userId } },
    });

    if (userUsageCount >= coupon.per_user_limit) {
      throw new BadRequestException('You have already used this coupon');
    }

    // Check target segment eligibility
    if (coupon.target_segment) {
      const segment = await this.segmentRepo.findOne({
        where: {
          user: { id: userId },
          segment_type: coupon.target_segment.toUpperCase().trim(),
        },
      });

      if (!segment || !segment.verified_at) {
        throw new BadRequestException(
          `This coupon code is only valid for verified ${coupon.target_segment.toUpperCase().trim()} accounts.`,
        );
      }
    }

    // Calculate discount
    let discountAmount: number;
    if (coupon.discount_type === 'PERCENTAGE') {
      discountAmount = (dto.order_amount * Number(coupon.discount_value)) / 100;
      if (coupon.max_discount_amount && discountAmount > Number(coupon.max_discount_amount)) {
        discountAmount = Number(coupon.max_discount_amount);
      }
    } else {
      discountAmount = Number(coupon.discount_value);
    }

    // Don't exceed order amount
    discountAmount = Math.min(discountAmount, dto.order_amount);

    return {
      valid: true,
      coupon_code: coupon.code,
      discount_type: coupon.discount_type,
      discount_amount: Math.round(discountAmount * 100) / 100,
      final_amount: Math.round((dto.order_amount - discountAmount) * 100) / 100,
    };
  }

  /**
   * Record coupon usage (called after order is created)
   */
  async recordUsage(couponCode: string, userId: number): Promise<void> {
    const coupon = await this.couponRepo.findOne({
      where: { code: couponCode.toUpperCase() },
    });

    if (!coupon) return;

    coupon.used_count += 1;
    await this.couponRepo.save(coupon);

    const usage = this.couponUsageRepo.create({
      coupon,
      user: { id: userId } as any,
    });
    await this.couponUsageRepo.save(usage);
  }
}
