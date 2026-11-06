import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { TokenBlacklistService } from '../../sessions/token-blacklist.service';
import { SessionsService } from '../../sessions/sessions.service';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { checkAccessToken, legacySunsetPassed } from '../../authentication/token-policy';
import { ErrorCode, coded } from '../errors/error-codes';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    private readonly configService: ConfigService,
    private readonly tokenBlacklistService: TokenBlacklistService,
    private readonly sessionsService: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Check if route is decorated with @Public()
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request: Request = context.switchToHttp().getRequest();
    const token = this.extractTokenFromHeader(request);

    if (isPublic) {
      // T0: a public route still recognises a valid access token, so the
      // response can be shaped by role (staff keep cost_price, trash and
      // status filters on GET /products). The token gets the full check
      // below; any failure leaves the caller anonymous, so a public route
      // never answers 401.
      if (token) {
        try {
          (request as any).user = await this.authenticate(token);
        } catch {
          // anonymous
        }
      }
      return true;
    }

    if (!token) {
      throw new UnauthorizedException(coded('Authentication token is required', ErrorCode.TOKEN_MISSING));
    }

    (request as any).user = await this.authenticate(token);
    return true;
  }

  /** Verifies an access token and its session; throws UnauthorizedException otherwise. */
  private async authenticate(token: string): Promise<JwtPayload> {
    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      // ── Token shape (B2): access type only; legacy formats until the sunset ──
      const verdict = checkAccessToken(
        payload,
        legacySunsetPassed(this.configService.get<string>('LEGACY_TOKEN_SUNSET_AT')),
      );
      if (!verdict.ok) {
        throw new UnauthorizedException(coded(verdict.reason, ErrorCode.TOKEN_INVALID));
      }

      // ── Instant revocation check (blacklisted JTI) ──
      if (payload.jti) {
        const isBlacklisted = await this.tokenBlacklistService.isBlacklisted(payload.jti);
        if (isBlacklisted) {
          throw new UnauthorizedException(coded('Token has been revoked', ErrorCode.SESSION_REVOKED));
        }
      }

      // ── Session validity check (revoked session) ──
      // Only check if token has a session ID (new tokens).
      // Old tokens without sid bypass this — backward compatible.
      //
      // Deliberately UNCACHED: PostgreSQL is asked on every request.
      // Decision B1.6 (ক): a 30–60 s session cache was evaluated and
      // rejected — the query is a primary-key lookup (~0.15 ms measured),
      // while a cache would let a revoked session live on whenever an
      // invalidation is missed or Redis drops the delete. Do not add a
      // cache in front of this call without revisiting that decision.
      // Covered by "no request skips the PostgreSQL session check" in
      // src/common/tests/jwt-auth-guard-redis.spec.ts.
      if (payload.sid) {
        const isActive = await this.sessionsService.isSessionActive(payload.sid);
        if (!isActive) {
          // AUTH-1: the extra lookup runs only on this failure path.
          throw new UnauthorizedException(coded('Session has been revoked', await this.inactiveSessionCode(payload.sid)));
        }
      }

      return payload;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      // AUTH-1: TOKEN_EXPIRED tells a client to refresh; TOKEN_INVALID does not.
      const expired = (err as Error | undefined)?.name === 'TokenExpiredError';
      throw new UnauthorizedException(
        coded('Invalid or expired token', expired ? ErrorCode.TOKEN_EXPIRED : ErrorCode.TOKEN_INVALID),
      );
    }
  }

  /** SESSION_EXPIRED when the session merely ran out; SESSION_REVOKED otherwise (and on any doubt). */
  private async inactiveSessionCode(sessionId: string): Promise<ErrorCode> {
    try {
      return (await this.sessionsService.getSessionState(sessionId)) === 'expired'
        ? ErrorCode.SESSION_EXPIRED
        : ErrorCode.SESSION_REVOKED;
    } catch {
      return ErrorCode.SESSION_REVOKED;
    }
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const authHeader = request.headers.authorization;
    if (!authHeader) return undefined;

    const [type, token] = authHeader.split(' ');
    return type === 'Bearer' ? token : undefined;
  }
}
