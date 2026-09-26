import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository, LessThan } from 'typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { UserSession } from './entities/user-session.entity';
import { HashingProvider } from '../authentication/provider/hashing.provider';
import { AdminSessionQueryDto } from './dto/admin-session-query.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    @InjectRepository(UserSession)
    private readonly sessionRepo: Repository<UserSession>,
    private readonly hashingProvider: HashingProvider,
    private readonly configService: ConfigService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // CREATE
  // ═══════════════════════════════════════════════════════════════

  /**
   * Create a new session row for a login event.
   * Returns the session UUID (used as `sid` in JWT payload).
   */
  async createSession(
    userId: number,
    rawRefreshToken: string,
    deviceInfo: string | null,
    ipAddress: string | null,
    expiresInMs: number,
  ): Promise<string> {
    // ── Enforce MAX_SESSIONS_PER_USER ──
    const maxSessions = this.configService.get<number>('MAX_SESSIONS_PER_USER') || 5;
    const activeSessions = await this.sessionRepo.find({
      where: { user_id: userId, is_active: true },
      order: { last_active_at: 'ASC' },
      select: ['id', 'last_active_at'],
    });

    if (activeSessions.length >= maxSessions) {
      // Auto-revoke oldest sessions to make room
      const sessionsToRevoke = activeSessions.slice(0, activeSessions.length - maxSessions + 1);
      for (const old of sessionsToRevoke) {
        await this.sessionRepo.update(old.id, { is_active: false });
        this.logger.log(`Auto-revoked oldest session ${old.id} for user ${userId} (limit: ${maxSessions})`);
      }
    }

    const hash = await this.hashingProvider.hashpassword(rawRefreshToken);
    const expiresAt = new Date(Date.now() + expiresInMs);

    const session = this.sessionRepo.create({
      user: { id: userId } as any,
      user_id: userId,
      refresh_token_hash: hash,
      device_info: deviceInfo ?? undefined,
      ip_address: ipAddress ?? undefined,
      expires_at: expiresAt,
      last_active_at: new Date(),
      is_active: true,
    });

    const saved = await this.sessionRepo.save(session);
    this.logger.log(`Session created: ${saved.id} for user ${userId}`);
    return saved.id;
  }

  // ═══════════════════════════════════════════════════════════════
  // VALIDATE & ROTATE
  // ═══════════════════════════════════════════════════════════════

  /**
   * Validate a refresh token against a session.
   * Returns true if session is active and token matches.
   */
  async validateSession(sessionId: string, rawRefreshToken: string): Promise<boolean> {
    const session = await this.sessionRepo.findOne({
      where: { id: sessionId, is_active: true },
    });

    if (!session) return false;
    if (session.expires_at < new Date()) return false;

    return this.hashingProvider.comparePassword(rawRefreshToken, session.refresh_token_hash);
  }

  /**
   * Rotate the refresh token hash for an existing session.
   * Called after a successful token refresh.
   */
  async rotateSession(
    sessionId: string,
    newRawRefreshToken: string,
    expiresInMs: number,
  ): Promise<void> {
    const hash = await this.hashingProvider.hashpassword(newRawRefreshToken);
    await this.sessionRepo.update(sessionId, {
      refresh_token_hash: hash,
      last_active_at: new Date(),
      expires_at: new Date(Date.now() + expiresInMs),
    });
  }

  /**
   * Quick check if a session is active (used by JwtAuthGuard).
   * Returns the is_active status.
   */
  async isSessionActive(sessionId: string): Promise<boolean> {
    const session = await this.sessionRepo.findOne({
      where: { id: sessionId },
      select: ['id', 'is_active'],
    });
    return session?.is_active ?? false;
  }

  // ═══════════════════════════════════════════════════════════════
  // REVOKE
  // ═══════════════════════════════════════════════════════════════

  /**
   * Revoke a single session by ID.
   */
  async revokeSession(sessionId: string): Promise<void> {
    const result = await this.sessionRepo.update(sessionId, { is_active: false });
    if (result.affected === 0) {
      throw new NotFoundException(`Session ${sessionId} not found`);
    }
    this.logger.log(`Session revoked: ${sessionId}`);
  }

  /**
   * Revoke ALL active sessions for a user.
   * Used on: password reset, account suspend, admin force-logout.
   */
  async revokeAllUserSessions(userId: number): Promise<number> {
    const result = await this.sessionRepo.update(
      { user_id: userId, is_active: true },
      { is_active: false },
    );
    this.logger.log(`Revoked ${result.affected} sessions for user ${userId}`);
    return result.affected ?? 0;
  }

  // ═══════════════════════════════════════════════════════════════
  // QUERY
  // ═══════════════════════════════════════════════════════════════

  /**
   * List active sessions for a specific user (self-service).
   */
  async getActiveSessions(userId: number): Promise<UserSession[]> {
    return this.sessionRepo.find({
      where: { user_id: userId, is_active: true },
      order: { last_active_at: 'DESC' },
      select: ['id', 'device_info', 'ip_address', 'last_active_at', 'created_at', 'is_active'],
    });
  }

  /**
   * Admin: paginated listing of all sessions with user info.
   */
  async getAllSessionsAdmin(
    query: AdminSessionQueryDto,
  ): Promise<PaginatedResult<UserSession>> {
    const { page = 1, limit = 20, sortBy = 'created_at', sortOrder = 'DESC', userId, search } = query;

    const qb = this.sessionRepo
      .createQueryBuilder('session')
      .leftJoinAndSelect('session.user', 'user')
      .select([
        'session.id',
        'session.user_id',
        'session.device_info',
        'session.ip_address',
        'session.expires_at',
        'session.last_active_at',
        'session.is_active',
        'session.created_at',
        'user.id',
        'user.full_name',
        'user.phone',
        'user.role',
      ]);

    if (userId) {
      qb.andWhere('session.user_id = :userId', { userId });
    }

    if (search) {
      qb.andWhere(
        '(user.full_name ILIKE :search OR user.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    qb.orderBy(`session.${sortBy}`, sortOrder as 'ASC' | 'DESC')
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

  // ═══════════════════════════════════════════════════════════════
  // CLEANUP CRON
  // ═══════════════════════════════════════════════════════════════

  /**
   * Periodic cleanup — delete expired & revoked sessions.
   * Runs every 6 hours.
   */
  @Cron(CronExpression.EVERY_6_HOURS)
  async cleanupExpiredSessions(): Promise<void> {
    const result = await this.sessionRepo.delete({
      is_active: false,
      expires_at: LessThan(new Date()),
    });
    if (result.affected && result.affected > 0) {
      this.logger.log(`Cleaned up ${result.affected} expired/revoked sessions`);
    }
  }
}
