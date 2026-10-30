import { Role } from '../enums/role.enum';

/**
 * Shape of the JWT access-token payload signed in
 * AuthenticationService.generateTokens() and attached to the request
 * by JwtAuthGuard. Use this instead of `any` wherever the authenticated
 * user is read off the request.
 *
 * Since B2 the refresh token carries only sub, sid, jti, typ and ver —
 * no phone and no role (see authentication/token-policy.ts).
 */
export interface JwtPayload {
  /** User id (subject). */
  sub: number;
  phone: string;
  role: Role;
  /** Token id — used for instant revocation via the blacklist. Own value per token since B2. */
  jti?: string;
  /** Session id — absent on legacy tokens. */
  sid?: string;
  /** 'access' | 'refresh' — absent on tokens issued before B2. */
  typ?: 'access' | 'refresh';
  /** Claim-set version — absent on tokens issued before B2. */
  ver?: number;
  /** Expiry, seconds since the epoch (set by jsonwebtoken). */
  exp?: number;
}
