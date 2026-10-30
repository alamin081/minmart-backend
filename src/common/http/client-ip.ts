import { isIP } from 'net';
import { Request } from 'express';

/**
 * ============================================================
 * B6 — trusted client IP
 * ============================================================
 *
 * Chain in this deployment (verified 2026-10-30):
 *
 *   client → Cloudflare edge → cloudflared (host) → Next.js :4000
 *          → backend :3000 on the Docker network
 *
 * Cloudflare appends the real client address as the RIGHT-most
 * X-Forwarded-For entry (anything the client sent stays on the left),
 * and refuses a client-supplied CF-Connecting-IP. The frontend's
 * middleware rewrites X-Forwarded-For from CF-Connecting-IP, or drops
 * it when the request did not come through Cloudflare.
 *
 * Express walks X-Forwarded-For right-to-left and stops at the first
 * address that is NOT a trusted proxy (`trust proxy`, set from
 * TRUSTED_PROXIES). That address is req.ip. Code must use req.ip via
 * resolveClientIp() — never parse X-Forwarded-For itself: its left-most
 * entry is whatever the client typed.
 *
 * Changing the chain changes TRUSTED_PROXIES:
 *  - backend reachable only from the Docker network (today):
 *      "loopback,uniquelocal"  (the default)
 *  - Cloudflare connecting to the backend directly (no tunnel, public IP):
 *      list Cloudflare's published ranges (https://www.cloudflare.com/ips/)
 *      explicitly instead of uniquelocal, and do not publish the port to
 *      anything else.
 *  - another reverse proxy in front (nginx, a load balancer): add exactly
 *      that proxy's address or CIDR — nothing wider.
 *  A private range must only be trusted while no untrusted host on that
 *  range can reach the backend port.
 */

/** Names Express/proxy-addr understands as address groups. */
const NAMED_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);

export const DEFAULT_TRUSTED_PROXIES = 'loopback,uniquelocal';

function validCidr(entry: string): boolean {
  const slash = entry.indexOf('/');
  if (slash < 0) return isIP(entry) !== 0;
  const ip = entry.slice(0, slash);
  const bits = entry.slice(slash + 1);
  const family = isIP(ip);
  if (family === 0 || !/^\d{1,3}$/.test(bits)) return false;
  const n = Number(bits);
  return family === 4 ? n >= 0 && n <= 32 : n >= 0 && n <= 128;
}

/**
 * TRUSTED_PROXIES → the Express `trust proxy` setting (a list).
 * Throws on "*", "true", a hop count, an empty entry or anything that is
 * not a named range, an IP or a CIDR — trusting "everything" would let
 * any caller choose its own IP.
 */
export function parseTrustedProxies(raw: unknown): string[] {
  const value = typeof raw === 'string' && raw.trim() !== '' ? raw : DEFAULT_TRUSTED_PROXIES;
  const entries = value.split(',').map((s) => s.trim());
  for (const entry of entries) {
    if (entry === '' || !(NAMED_RANGES.has(entry) || validCidr(entry))) {
      throw new Error(
        'Invalid TRUSTED_PROXIES: expected a comma-separated list of loopback, linklocal, uniquelocal, IPs or CIDRs (never "*").',
      );
    }
  }
  return entries;
}

/** The client address Express derived under `trust proxy`. */
export function resolveClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}
