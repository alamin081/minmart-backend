import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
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
import { ErrorCode, coded } from '../common/errors/error-codes';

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
    // withDeleted: an anonymised row is soft-deleted, and must answer 409, not 404.
    const user = await this.userRepo.findOne({ where: { id }, withDeleted: true });
    if (!user) throw new NotFoundException('User not found');
    if (user.deleted_at || user.phone === deletedAccountPhone(id)) {
      throw new ConflictException('User already anonymized');
    }
    await this.assertNoActiveOrders(id);

    await this.anonymizeAccount(id, { by: 'admin', actorId: adminUserId });
    return { message: 'User anonymized successfully' };
  }

  /** Orders still being fulfilled (PENDING … OUT_FOR_DELIVERY) block a deletion. */
  async assertNoActiveOrders(userId: number): Promise<void> {
    const active = await this.orderRepo.count({
      where: { user: { id: userId }, status: In(ACTIVE_ORDER_STATUSES) },
    });
    if (active > 0) {
      throw new ConflictException(
        coded('Account has orders that are still being processed', ErrorCode.ACCOUNT_HAS_ACTIVE_ORDERS),
      );
    }
  }

  /**
   * AUTH-3 — take the person out of an account and keep the business
   * records. Shared by DELETE /users/me and the admin anonymize route.
   *
   * Removed: name, e-mail, phone (replaced by a unique placeholder, which
   * frees the number for a new signup), password (replaced by a random
   * value that is not a hash, so no password matches), address, gender,
   * avatar, reset token; saved addresses, cart, wishlist, notifications;
   * the link from search logs. Every session is revoked.
   * Kept without personal data: orders (amounts, items, status history;
   * shipping address/phone/e-mail and the customer's note are blanked),
   * payments (amount, status, transaction ids; the raw gateway payload is
   * cut down to non-personal keys), coupon usage, reviews (shown as
   * "Deleted User"), audit rows (ids only).
   *
   * Sessions are revoked before and after the transaction: a revocation
   * that fails aborts the deletion (503), and the second pass catches a
   * session opened in between. The caller blacklists its access token.
   */
  async anonymizeAccount(
    userId: number,
    opts: { by: 'self' | 'admin'; actorId: number; ipAddress?: string },
  ): Promise<void> {
    // The owner ending every session is USER_LOGOUT_ALL; a distinct
    // ACCOUNT_DELETED value needs a Postgres enum migration (not in AUTH-3).
    const self = opts.by === 'self';
    const action = self ? 'ACCOUNT_SELF_DELETED' : 'USER_ANONYMIZED';
    try {
      await this.sessionsService.revokeAllUserSessions(
        userId,
        self ? SessionRevocationReason.USER_LOGOUT_ALL : SessionRevocationReason.ADMIN_REVOKED,
      );
    } catch {
      this.logger.error(`Account deletion aborted for user ${userId}: sessions could not be revoked`);
      throw new ServiceUnavailableException('Account could not be deleted. Please try again.');
    }

    await this.userRepo.manager.transaction(async (m) => {
      await m.update(User, { id: userId }, {
        full_name: DELETED_USER_NAME,
        email: null as any,
        phone: deletedAccountPhone(userId),
        password: `!deleted:${randomBytes(32).toString('hex')}`,
        address: null as any,
        gender: null as any,
        avatar_url: null as any,
        password_reset_token: null as any,
        password_reset_expires: null as any,
        must_change_password: false,
        status: AccountStatus.INACTIVE,
        deleted_at: new Date(),
      });
      await m.query('DELETE FROM "user_addresses" WHERE "user_id" = $1', [userId]);
      // cart_items and wishlist_items go with their parent (ON DELETE CASCADE).
      await m.query('DELETE FROM "carts" WHERE "user_id" = $1', [userId]);
      await m.query('DELETE FROM "wishlists" WHERE "user_id" = $1', [userId]);
      await m.query('DELETE FROM "notifications" WHERE "user_id" = $1', [userId]);
      await m.query('UPDATE "search_logs" SET "user_id" = NULL WHERE "user_id" = $1', [userId]);
      await m.query(
        `UPDATE "orders" SET "shipping_address" = $2, "shipping_phone" = $2, "shipping_email" = NULL, "notes" = NULL
          WHERE "user_id" = $1`,
        [userId, DELETED_PLACEHOLDER],
      );
      await m.query(
        `UPDATE "payments" p
            SET "gateway_url" = NULL,
                "gateway_response" = CASE
                  WHEN jsonb_typeof(p."gateway_response") = 'object' THEN (
                    SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                      FROM jsonb_each(p."gateway_response") AS e
                     WHERE e.key = ANY($2::text[]))
                  ELSE NULL END
           FROM "orders" o
          WHERE p."order_id" = o."id" AND o."user_id" = $1`,
        [userId, KEPT_GATEWAY_KEYS],
      );
    });

    await this.sessionsService.revokeAllUserSessions(
      userId,
      self ? SessionRevocationReason.USER_LOGOUT_ALL : SessionRevocationReason.ADMIN_REVOKED,
    );

    // Who deleted which account, when and from where. Never the old values.
    await this.auditService.log({
      userId: opts.actorId,
      action,
      entityType: 'user',
      entityId: userId,
      newValues: { status: AccountStatus.INACTIVE, anonymized: true },
      ipAddress: opts.ipAddress,
    });
    this.logger.log(`Account ${userId} anonymized (${action}); sessions revoked`);
  }
}

/** Order states that still need the customer's contact details. */
export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
  OrderStatus.OUT_FOR_DELIVERY,
];

const DELETED_USER_NAME = 'Deleted User';
const DELETED_PLACEHOLDER = 'deleted';

/**
 * Placeholder phone of a deleted account: unique (one per id), at most
 * 20 characters (the column is varchar(20); the old `deleted_<id>_<ms>`
 * was 23+ and failed), and never a valid phone number, so login and
 * signup validation never match it.
 */
export function deletedAccountPhone(userId: number): string {
  return `deleted-${userId}`;
}

/**
 * Payment gateway keys kept after a deletion: ids, amounts and outcome,
 * needed for accounting and disputes. Anything else in the raw payload
 * (it may echo the customer's name, phone, e-mail or address) is dropped.
 */
export const KEPT_GATEWAY_KEYS: readonly string[] = [
  'status', 'tran_id', 'val_id', 'bank_tran_id', 'amount', 'store_amount', 'currency',
  'currency_type', 'currency_amount', 'card_type', 'card_brand', 'tran_date',
  'validated_on', 'risk_level', 'risk_title', 'error', 'failedreason', 'rejected_at',
];
