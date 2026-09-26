import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { Role } from '../common/enums/role.enum';
import { AccountStatus } from '../common/enums/account-status.enum';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';
import { AuditService } from '../audit/audit.service';
import { SessionsService } from '../sessions/sessions.service';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly auditService: AuditService,
    private readonly sessionsService: SessionsService,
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
  async findAll(
    query: PaginationQueryDto & { search?: string; role?: Role },
  ): Promise<PaginatedResult<User>> {
    const { page = 1, limit = 20, sortBy = 'created_at', sortOrder = 'DESC', search, role } = query;

    const qb = this.userRepo.createQueryBuilder('user');

    if (search) {
      qb.where(
        '(user.full_name ILIKE :search OR user.email ILIKE :search OR user.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    if (role) {
      qb.andWhere('user.role = :role', { role });
    }

    qb.orderBy(`user.${sortBy}`, sortOrder as 'ASC' | 'DESC')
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
      await this.sessionsService.revokeAllUserSessions(userId);
      await this.updateRefreshToken(userId, null);
    }

    return saved;
  }

  /**
   * SUPER_ADMIN only: Change user role
   */
  async updateRole(userId: number, dto: UpdateUserRoleDto): Promise<User> {
    const user = await this.findById(userId);

    // Cannot change another SUPER_ADMIN's role
    if (user.role === Role.SUPER_ADMIN) {
      throw new ForbiddenException('Cannot change SUPER_ADMIN role');
    }

    user.role = dto.role;
    return this.userRepo.save(user);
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
