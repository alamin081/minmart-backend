import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { Order } from '../orders/entities/order.entity';
import { UserAddress } from '../user-addresses/entities/user-address.entity';
import { UserAddressesService } from '../user-addresses/user-addresses.service';
import { CustomerStats } from './interfaces/customer-stats.interface';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { Role } from '../common/enums/role.enum';
import { AccountStatus } from '../common/enums/account-status.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { resolveSortColumn, USER_SORT_COLUMNS } from '../common/helpers/sort.helper';
import { UserQueryDto } from './dto/user-query.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';
import { AuditService } from '../audit/audit.service';
import { SessionsService } from '../sessions/sessions.service';
import { SessionRevocationReason } from '../sessions/session.constants';

/**
 * Raw shape of the customer-stats aggregate.
 *
 * Postgres returns COUNT as a bigint and SUM over a `decimal` column
 * as numeric; node-postgres hands both back as strings to avoid
 * precision loss, so nothing here is typed as number.
 */
interface CustomerStatsRow {
  total_orders: string;
  cancelled_orders: string;
  delivered_orders: string;
  total_spent: string;
  pending_amount: string;
  first_order_at: Date | null;
  last_order_at: Date | null;
}

/** Bigint string to a safe integer; absent or unparseable means 0. */
function toCount(value: string | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Numeric string to money; absent or unparseable means 0. */
function toAmount(value: string | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? round2(n) : 0;
}

/** Two decimal places — money, not a float tail like 1166.6666666666667. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    private readonly auditService: AuditService,
    private readonly sessionsService: SessionsService,
    private readonly userAddressesService: UserAddressesService,
  ) {}

  /**
   * Find user by ID
   */
  async findById(id: number): Promise<User> {
    const user = await this.userRepo.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return user;
  }

  /**
   * Find user by phone (used by auth)
   */
  async findByPhone(phone: string): Promise<User | null> {
    return this.userRepo.findOne({
      where: { phone },
      select: [
        'id', 'full_name', 'email', 'phone', 'password',
        'role', 'status', 'address', 'gender', 'avatar_url',
        'refresh_token', 'created_at',
      ],
    });
  }

  /**
   * Find user by email (used by auth)
   */
  async findByEmail(email: string): Promise<User | null> {
    return this.userRepo.findOne({
      where: { email },
      select: [
        'id', 'full_name', 'email', 'phone', 'password',
        'role', 'status', 'refresh_token',
        'password_reset_token', 'password_reset_expires',
      ],
    });
  }

  /**
   * Create a new user (used by auth signup)
   */
  async create(data: Partial<User>): Promise<User> {
    // Check for existing phone
    const existsByPhone = await this.userRepo.findOne({
      where: { phone: data.phone },
    });
    if (existsByPhone) {
      throw new ConflictException('User with this phone already exists');
    }

    // Check for existing email
    if (data.email) {
      const existsByEmail = await this.userRepo.findOne({
        where: { email: data.email },
      });
      if (existsByEmail) {
        throw new ConflictException('User with this email already exists');
      }
    }

    const user = this.userRepo.create(data);
    return this.userRepo.save(user);
  }

  /**
   * Get own profile
   */
  async getProfile(userId: number): Promise<User> {
    return this.findById(userId);
  }

  /**
   * Update own profile
   */
  async updateProfile(userId: number, dto: UpdateProfileDto): Promise<User> {
    const user = await this.findById(userId);

    // Check email uniqueness if changing
    if (dto.email && dto.email !== user.email) {
      const existsByEmail = await this.userRepo.findOne({
        where: { email: dto.email },
      });
      if (existsByEmail) {
        throw new ConflictException('Email already in use');
      }
    }

    Object.assign(user, dto);
    return this.userRepo.save(user);
  }

  /**
   * Admin: List all users with pagination and search
   */
  async findAll(query: UserQueryDto): Promise<PaginatedResult<User>> {
    const {
      page = 1,
      limit = 20,
      sortBy = 'created_at',
      sortOrder = 'DESC',
      search,
      role,
      status,
    } = query;

    const qb = this.userRepo.createQueryBuilder('user');

    if (search) {
      // Bracketed and ANDed, so the trailing ORs cannot widen the role
      // or status filter that follows.
      qb.andWhere(
        '(user.full_name ILIKE :search OR user.email ILIKE :search OR user.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    if (role) {
      qb.andWhere('user.role = :role', { role });
    }

    if (status) {
      qb.andWhere('user.status = :status', { status });
    }

    const sortColumn = resolveSortColumn(USER_SORT_COLUMNS, sortBy, 'created_at');
    qb.orderBy(`user.${sortColumn}`, sortOrder)
      .skip((page - 1) * limit)
      .take(limit);

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Admin: Update user status (active/inactive/suspended)
   */
  async updateStatus(userId: number, dto: UpdateUserStatusDto): Promise<User> {
    const user = await this.findById(userId);

    // Cannot change SUPER_ADMIN status
    if (user.role === Role.SUPER_ADMIN) {
      throw new ForbiddenException('Cannot change SUPER_ADMIN status');
    }

    user.status = dto.status;
    const saved = await this.userRepo.save(user);

    // Security: revoke all sessions when suspending or deactivating
    if (dto.status === AccountStatus.SUSPENDED || dto.status === AccountStatus.INACTIVE) {
      await this.sessionsService.revokeAllUserSessions(userId, SessionRevocationReason.ACCOUNT_SUSPENDED);
      await this.updateRefreshToken(userId, null);
    }

    return saved;
  }

  /**
   * SUPER_ADMIN only: Change user role
   *
   * GAP-19: the role travels inside the access token, so a token minted
   * before a demotion still carries the old role until it expires. The
   * guard reads the claim, not the row, so a demoted admin would keep
   * admin authority for the remainder of that token's life — and could
   * refresh it onwards, since refresh re-mints from the session rather
   * than re-checking what changed. Revoking every session forces the
   * next request to re-authenticate and pick up the new role.
   *
   * Mirrors updateStatus(), which already revokes on suspension.
   */
  async updateRole(userId: number, dto: UpdateUserRoleDto): Promise<User> {
    const user = await this.findById(userId);

    // Cannot change another SUPER_ADMIN's role
    if (user.role === Role.SUPER_ADMIN) {
      throw new ForbiddenException('Cannot change SUPER_ADMIN role');
    }

    const previousRole = user.role;
    user.role = dto.role;
    const saved = await this.userRepo.save(user);

    // A no-op write is not a privilege change, so it does not justify
    // signing the user out of every device.
    if (previousRole !== dto.role) {
      await this.sessionsService.revokeAllUserSessions(userId, SessionRevocationReason.ROLE_CHANGED);
      await this.updateRefreshToken(userId, null);
      this.logger.warn(
        `Role changed for user ${userId}: ${previousRole} -> ${dto.role}; all sessions revoked`,
      );
    }

    return saved;
  }

  /**
   * Update refresh token (used by auth)
   */
  async updateRefreshToken(userId: number, hashedToken: string | null): Promise<void> {
    await this.userRepo.update(userId, { refresh_token: hashedToken as any });
  }

  /**
   * Update password reset token (used by auth)
   */
  async updatePasswordResetToken(
    userId: number,
    token: string | null,
    expires: Date | null,
  ): Promise<void> {
    await this.userRepo.update(userId, {
      password_reset_token: token as any,
      password_reset_expires: expires as any,
    });
  }

  /**
   * Update password (used by auth)
   */
  async updatePassword(userId: number, hashedPassword: string): Promise<void> {
    await this.userRepo.update(userId, {
      password: hashedPassword,
      password_reset_token: null as any,
      password_reset_expires: null as any,
    });
  }

  // ─── Admin: Customer 360 ─────────────────────────────────────

  /**
   * Admin: order statistics for one customer.
   *
   * One aggregate pass over `orders`, fully parameterised — every
   * status literal is a bound parameter, nothing is interpolated. The
   * `user_id` predicate hits the index on the FK, and the whole figure
   * set comes back as a single row, so this does not grow with the
   * customer's order count.
   *
   * A customer with no orders is not an error: the aggregate still
   * returns one row, of COUNT 0 and SQL NULLs, which normalises to
   * zeroes and nulls below.
   *
   * See CustomerStats for why DELIVERED drives the money figures while
   * the counts include every status.
   */
  async getCustomerStats(id: number): Promise<CustomerStats> {
    // 404 before aggregating — "no such customer" and "customer with no
    // orders" are different answers and must not collapse into zeroes.
    await this.findById(id);

    const raw = await this.orderRepo
      .createQueryBuilder('o')
      .select('COUNT(*)', 'total_orders')
      .addSelect('COUNT(*) FILTER (WHERE o.status = :cancelled)', 'cancelled_orders')
      .addSelect('COUNT(*) FILTER (WHERE o.status = :delivered)', 'delivered_orders')
      .addSelect(
        'COALESCE(SUM(o.final_amount) FILTER (WHERE o.status = :delivered), 0)',
        'total_spent',
      )
      // The in-flight statuses are listed one by one rather than as
      // "everything that is neither DELIVERED nor CANCELLED", so a
      // status added to the enum later does not silently start counting
      // as money owed.
      .addSelect(
        `COALESCE(SUM(o.final_amount) FILTER (
           WHERE o.status IN (:pending, :confirmed, :processing, :outForDelivery)
         ), 0)`,
        'pending_amount',
      )
      .addSelect('MIN(o.created_at) FILTER (WHERE o.status <> :cancelled)', 'first_order_at')
      .addSelect('MAX(o.created_at) FILTER (WHERE o.status <> :cancelled)', 'last_order_at')
      .where('o.user_id = :userId', { userId: id })
      .setParameters({
        cancelled: OrderStatus.CANCELLED,
        delivered: OrderStatus.DELIVERED,
        pending: OrderStatus.PENDING,
        confirmed: OrderStatus.CONFIRMED,
        processing: OrderStatus.PROCESSING,
        outForDelivery: OrderStatus.OUT_FOR_DELIVERY,
      })
      .getRawOne<CustomerStatsRow>();

    // COUNT comes back as a bigint string and SUM over `decimal` as a
    // numeric string; both are converted once, here.
    const deliveredOrders = toCount(raw?.delivered_orders);
    const totalSpent = toAmount(raw?.total_spent);

    return {
      total_orders: toCount(raw?.total_orders),
      cancelled_orders: toCount(raw?.cancelled_orders),
      total_spent: totalSpent,
      average_order_value: deliveredOrders > 0 ? round2(totalSpent / deliveredOrders) : 0,
      pending_amount: toAmount(raw?.pending_amount),
      first_order_at: raw?.first_order_at ?? null,
      last_order_at: raw?.last_order_at ?? null,
    };
  }

  /**
   * Admin: a customer's saved delivery addresses.
   *
   * Reads through UserAddressesService so there is one query for
   * addresses in the codebase. The self-scoped GET /user-addresses
   * endpoint is untouched: that one derives the id from the JWT, this
   * one takes it from the path and is guarded by @Roles.
   */
  async getCustomerAddresses(id: number): Promise<UserAddress[]> {
    await this.findById(id);
    return this.userAddressesService.findByUser(id);
  }

  // ─── GDPR: Right to be Forgotten (Anonymize) ────────────────

  /**
   * Anonymize user data — irreversible.
   * Replaces all PII with placeholder values, sets INACTIVE status.
   * Orders, reviews, and audit logs remain intact for business integrity.
   */
  async anonymizeUser(id: number, adminUserId: number): Promise<{ message: string }> {
    const user = await this.userRepo.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (user.status === AccountStatus.INACTIVE && user.email === null) {
      throw new ConflictException('User already anonymized');
    }

    await this.userRepo.update(id, {
      full_name: 'Deleted User',
      email: null as any,
      phone: `deleted_${id}_${Date.now()}`,
      avatar_url: null as any,
      address: null as any,
      status: AccountStatus.INACTIVE,
      refresh_token: null as any,
      deleted_at: new Date(),
    });

    // Audit log — immutable record of who anonymized whom
    await this.auditService.log({
      userId: adminUserId,
      action: 'USER_ANONYMIZED',
      entityType: 'user',
      entityId: id,
      oldValues: {
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        status: user.status,
      },
      newValues: {
        full_name: 'Deleted User',
        email: null,
        status: AccountStatus.INACTIVE,
      },
    });

    return { message: 'User anonymized successfully' };
  }
}
