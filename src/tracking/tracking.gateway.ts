import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, OnModuleDestroy, OnModuleInit, Optional, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TrackingLog } from './entities/tracking-log.entity';
import { isValidLatitude, isValidLongitude } from './coordinates';
import { Delivery } from '../delivery/entities/delivery.entity';
import {
  DeliveryAccessService,
  canSeeDelivery,
  canWriteLocation,
} from '../delivery/delivery-access.service';
import { SessionsService } from '../sessions/sessions.service';
import { TokenBlacklistService } from '../sessions/token-blacklist.service';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { checkAccessToken, legacySunsetPassed } from '../authentication/token-policy';
import { Role } from '../common/enums/role.enum';
import { SWEEP_QUERY_CHUNK, SocketEndReason, parseSweepIntervalMs } from './ws-sweep';
import { TrackingLocationCacheService } from './tracking-location-cache.service';

/**
 * Identity kept on the socket after the handshake. `exp` is the access
 * token's expiry (seconds): B7 ends the socket when it passes, and the
 * client reconnects with a fresh token.
 */
type SocketUser = Pick<JwtPayload, 'sub' | 'role' | 'sid' | 'jti'> & { exp?: number };

/** What one sweep did; returned for tests and logged when non-zero. */
export interface SweepResult {
  checked: number;
  disconnected: number;
  /** false when the session query failed and that check was skipped this round */
  sessionsChecked: boolean;
  skipped?: boolean;
}

/** True once the token's expiry has passed. A token without exp is judged by its session alone. */
function tokenExpired(user: SocketUser, nowMs: number): boolean {
  return typeof user.exp === 'number' && user.exp * 1000 <= nowMs;
}

/**
 * One reply for "no such order" and "not yours", so a caller cannot
 * walk sequential ids to learn which orders exist.
 */
const ORDER_NOT_TRACKABLE = 'Order not found';

interface LocationUpdate {
  deliveryId: number;
  /** Optional; the order is derived from the delivery. If sent, it must match. */
  orderId?: number;
  latitude: number;
  longitude: number;
}

@WebSocketGateway({
  cors: { origin: process.env.FRONTEND_URL || 'http://localhost:4000', credentials: true },
  namespace: '/tracking',
})
export class TrackingGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(TrackingGateway.name);
  private agentSockets: Map<number, string> = new Map();
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(
    @InjectRepository(TrackingLog)
    private readonly trackingLogRepo: Repository<TrackingLog>,
    private readonly deliveryAccess: DeliveryAccessService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly sessionsService: SessionsService,
    private readonly tokenBlacklistService: TokenBlacklistService,
    @Optional() private readonly locationCache?: TrackingLocationCacheService,
  ) {}

  /**
   * Same three checks as JwtAuthGuard: signature and expiry, then the
   * blacklist, then the session. A logged-out token is refused here
   * exactly as it is on HTTP.
   */
  async handleConnection(client: Socket) {
    try {
      const authHeader = client.handshake.headers.authorization || client.handshake.auth?.token;
      if (!authHeader) {
        throw new UnauthorizedException('Missing token');
      }

      const token = authHeader.replace('Bearer ', '');
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      // Same token-shape rule as JwtAuthGuard (B2).
      const verdict = checkAccessToken(
        payload,
        legacySunsetPassed(this.configService.get<string>('LEGACY_TOKEN_SUNSET_AT')),
      );
      if (!verdict.ok) {
        throw new UnauthorizedException(verdict.reason);
      }

      const user: SocketUser = {
        sub: payload.sub,
        role: payload.role,
        sid: payload.sid,
        jti: payload.jti,
        exp: payload.exp,
      };
      if (!(await this.isStillValid(user))) {
        throw new UnauthorizedException('Token has been revoked');
      }

      client.data.user = user;
      this.logger.log(`Client connected: ${client.id} (User: ${payload.sub})`);

      if (payload.role === 'DELIVERY_AGENT') {
        this.agentSockets.set(payload.sub, client.id);
      }
    } catch (error) {
      this.logger.warn(`Connection rejected: ${client.id} - ${error.message}`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
    const userId = client.data.user?.sub;
    if (userId && this.agentSockets.get(userId) === client.id) {
      this.agentSockets.delete(userId);
    }
  }

  /**
   * Join an order's room to receive its live location.
   *
   * A socket can stay open for hours, so the token is re-checked on
   * every subscribe, not only at connect: a logout mid-stream stops the
   * next subscription. Then the caller must be allowed to see the order:
   * its owner, staff (SUPER_ADMIN / ADMIN / MANAGER — the same rule as
   * the HTTP order endpoints), or the delivery agent assigned to it.
   * Positions only reach the room while the delivery is live — see
   * handleLocationUpdate.
   */
  @SubscribeMessage('track_order')
  async handleTrackOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { orderId: number },
  ) {
    const user = await this.liveUserOrDisconnect(client);
    if (!user) {
      return { event: 'error', data: { message: 'Session is no longer valid' } };
    }

    const orderId = Number(data?.orderId);
    if (!Number.isInteger(orderId) || orderId < 1) {
      return { event: 'error', data: { message: 'Invalid payload' } };
    }

    const ctx = await this.deliveryAccess.forOrder(orderId);
    if (!ctx || !canSeeDelivery(user, ctx)) {
      this.logger.warn(`User ${user.sub} refused tracking for order ${orderId}`);
      return { event: 'error', data: { message: ORDER_NOT_TRACKABLE } };
    }

    const room = `order_${orderId}`;
    client.join(room);
    this.logger.log(`Client ${client.id} joined room ${room}`);
    return { event: 'tracking_started', data: { orderId } };
  }

  /**
   * Delivery agent sends a position.
   *
   * Every refusal happens before anything is written or broadcast:
   * the caller must still hold a live session, be a DELIVERY_AGENT,
   * send valid coordinates (0 is valid), be the agent assigned to this
   * delivery, and the delivery must be under way. The room is the
   * delivery's own order, derived on the server — a client-supplied
   * orderId is only accepted if it matches, so a position can never be
   * pushed into another order's room.
   */
  @SubscribeMessage('update_location')
  async handleLocationUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: LocationUpdate,
  ) {
    const user = await this.liveUserOrDisconnect(client);
    if (!user) {
      return { event: 'error', data: { message: 'Session is no longer valid' } };
    }
    if (user.role !== Role.DELIVERY_AGENT) {
      return { event: 'error', data: { message: 'Unauthorized: Only delivery agents can update location' } };
    }

    const deliveryId = Number(data?.deliveryId);
    if (!Number.isInteger(deliveryId) || deliveryId < 1) {
      return { event: 'error', data: { message: 'Invalid payload' } };
    }
    if (!isValidLatitude(data?.latitude) || !isValidLongitude(data?.longitude)) {
      return { event: 'error', data: { message: 'Invalid coordinates' } };
    }

    const ctx = await this.deliveryAccess.forDelivery(deliveryId);
    if (!ctx || !canWriteLocation(user, ctx)) {
      this.logger.warn(`Agent ${user.sub} refused location update for delivery ${deliveryId}`);
      return { event: 'error', data: { message: 'Not allowed to update the location of this delivery' } };
    }
    if (data.orderId !== undefined && Number(data.orderId) !== ctx.orderId) {
      this.logger.warn(`Agent ${user.sub} sent order ${data.orderId} for delivery ${deliveryId}`);
      return { event: 'error', data: { message: 'Delivery does not belong to that order' } };
    }

    try {
      const cacheResult = this.locationCache
        ? await this.locationCache.recordLocation({
            deliveryId,
            orderId: ctx.orderId,
            agentId: user.sub,
            latitude: data.latitude,
            longitude: data.longitude,
          })
        : { shouldPersistToDb: true, cached: false, timestamp: new Date() };

      if (cacheResult.shouldPersistToDb) {
        const log = this.trackingLogRepo.create({
          delivery: { id: deliveryId } as Delivery,
          latitude: data.latitude,
          longitude: data.longitude,
        });
        await this.trackingLogRepo.save(log);
      }

      this.server.to(`order_${ctx.orderId}`).emit('location_update', {
        latitude: data.latitude,
        longitude: data.longitude,
        timestamp: cacheResult.timestamp.toISOString(),
      });

      return { event: 'location_saved' };
    } catch (e) {
      this.logger.error(`Failed to update location: ${e.message}`);
      return { event: 'error', data: { message: 'Failed to save location' } };
    }
  }

  /**
   * The socket's identity if its token is still good; otherwise the
   * socket is disconnected and null returned.
   */
  private async liveUserOrDisconnect(client: Socket): Promise<SocketUser | null> {
    const user = client.data.user as SocketUser | undefined;
    if (!user || tokenExpired(user, Date.now()) || !(await this.isStillValid(user))) {
      client.disconnect();
      return null;
    }
    return user;
  }

  // ═══════════════════════════════════════════════════════════════
  // B7 — periodic session sweep
  // ═══════════════════════════════════════════════════════════════

  /**
   * Start the sweep. Every instance sweeps only the sockets connected to
   * IT (socket.io keeps them in this process), so running the timer on
   * every instance is correct, not a duplicate: no cross-instance lock is
   * needed and none is taken. The timer is unref'd so it never holds the
   * process open, and cleared on shutdown.
   */
  onModuleInit(): void {
    const intervalMs = parseSweepIntervalMs(this.configService.get('WS_SWEEP_INTERVAL_MS'));
    this.sweepTimer = setInterval(() => {
      this.sweepSockets().catch((e: Error) => this.logger.error(`WebSocket sweep failed: ${e.message}`));
    }, intervalMs);
    this.sweepTimer.unref?.();
    this.logger.log(`WebSocket session sweep every ${intervalMs / 1000}s`);
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /**
   * Re-check every connected socket; disconnect those whose access token
   * has expired, whose jti is blacklisted, or whose session is no longer
   * live (revoked, inactive, idle- or absolute-expired).
   *
   * Sessions are checked with ONE query per sweep (per SWEEP_QUERY_CHUNK
   * sessions), never one per socket. If that query fails, the session
   * check is skipped for this round — a database blip must not
   * disconnect every legitimate user — while the token-expiry and
   * blacklist checks, which need no database, still apply. A sweep that
   * is still running when the next tick fires is not started twice.
   */
  async sweepSockets(nowMs: number = Date.now()): Promise<SweepResult> {
    if (this.sweeping) return { checked: 0, disconnected: 0, sessionsChecked: false, skipped: true };
    this.sweeping = true;
    try {
      const sockets = this.connectedSockets();
      const pending: Array<{ client: Socket; user: SocketUser }> = [];
      let disconnected = 0;

      for (const client of sockets) {
        const user = client.data?.user as SocketUser | undefined;
        if (!user) {
          this.endSocket(client, SocketEndReason.UNAUTHENTICATED);
          disconnected++;
        } else if (tokenExpired(user, nowMs)) {
          this.endSocket(client, SocketEndReason.TOKEN_EXPIRED);
          disconnected++;
        } else {
          pending.push({ client, user });
        }
      }

      const blacklisted = await Promise.all(
        pending.map(({ user }) =>
          // The blacklist is Redis/memory, not the database. Fail-open per
          // socket, like the HTTP guard: the session check still runs.
          user.jti ? this.tokenBlacklistService.isBlacklisted(user.jti).catch(() => false) : Promise.resolve(false),
        ),
      );
      const remaining = pending.filter((entry, i) => {
        if (!blacklisted[i]) return true;
        this.endSocket(entry.client, SocketEndReason.TOKEN_REVOKED);
        disconnected++;
        return false;
      });

      let sessionsChecked = true;
      const sids = [...new Set(remaining.map(({ user }) => user.sid).filter((s): s is string => !!s))];
      if (sids.length > 0) {
        try {
          const live = new Set<string>();
          for (let i = 0; i < sids.length; i += SWEEP_QUERY_CHUNK) {
            for (const id of await this.sessionsService.findLiveSessionIds(sids.slice(i, i + SWEEP_QUERY_CHUNK))) {
              live.add(id);
            }
          }
          for (const { client, user } of remaining) {
            if (user.sid && !live.has(user.sid)) {
              this.endSocket(client, SocketEndReason.SESSION_ENDED);
              disconnected++;
            }
          }
        } catch (e) {
          sessionsChecked = false;
          this.logger.warn(`WebSocket sweep: session check skipped this round (${(e as Error).name})`);
        }
      }

      if (disconnected > 0) {
        this.logger.log(`WebSocket sweep: ${disconnected} of ${sockets.length} socket(s) disconnected`);
      }
      return { checked: sockets.length, disconnected, sessionsChecked };
    } finally {
      this.sweeping = false;
    }
  }

  /** Sockets of this namespace on this instance. Nest injects the Namespace here. */
  private connectedSockets(): Socket[] {
    const server = this.server as unknown as { sockets?: unknown } | undefined;
    const holder = server?.sockets;
    if (holder instanceof Map) return [...(holder as Map<string, Socket>).values()];
    const nested = (holder as { sockets?: unknown } | undefined)?.sockets;
    return nested instanceof Map ? [...(nested as Map<string, Socket>).values()] : [];
  }

  /** Tell the client why (a fixed code, nothing internal), then close it. */
  private endSocket(client: Socket, reason: SocketEndReason): void {
    try {
      client.emit('session_ended', { reason });
    } finally {
      client.disconnect(true);
    }
  }

  /** Not blacklisted, and its session (if it names one) is still live. */
  private async isStillValid(user: SocketUser): Promise<boolean> {
    if (user.jti && (await this.tokenBlacklistService.isBlacklisted(user.jti))) {
      return false;
    }
    // Tokens without sid predate sessions and are accepted, as on HTTP,
    // until the legacy sunset (B2).
    if (user.sid && !(await this.sessionsService.isSessionActive(user.sid))) {
      return false;
    }
    return true;
  }
}
