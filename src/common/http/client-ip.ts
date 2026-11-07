import { isIP } from 'net';
import { createHash, timingSafeEqual } from 'crypto';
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

/** "::ffff:203.0.113.5" → "203.0.113.5"; other addresses unchanged (IPv6 lower-cased). */
export function normalizeIp(ip: string): string {
  const v = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  return mapped && isIP(mapped[1]) === 4 ? mapped[1] : v;
}

/** The client address Express derived under `trust proxy` (IPv4-mapped IPv6 as plain IPv4). */
export function resolveClientIp(req: Request): string {
  const ip = req.ip || req.socket?.remoteAddress;
  return ip ? normalizeIp(ip) : 'unknown';
}

/**
 * ============================================================
 * AUTH-2 (T-CONN A2) — where the client address comes from
 * ============================================================
 *
 * Measured 2026-11-07 (docs/mobile/PHASE_1_ADDENDUM_DIRECT_BACKEND.md):
 * with Docker Desktop, everything that reaches the published port
 * 127.0.0.1:3000 — Windows tools, the emulator, AND cloudflared for
 * api-dev — arrives from the Docker gateway (172.18.0.1). That address
 * is in `uniquelocal`, so it is a trusted proxy, and Express believed a
 * client-typed X-Forwarded-For: a direct caller could choose its own IP.
 * The gateway cannot be distrusted either, because the tunnel uses it too.
 *
 * CLIENT_IP_SOURCE decides which header a trusted proxy may name the
 * client with:
 *
 *  - "cf-connecting-ip" (default): only CF-Connecting-IP. Cloudflare sets
 *    it to the address that connected to the edge and refuses a
 *    client-supplied one. X-Forwarded-For is rebuilt from it, or removed
 *    when it is missing or not a single valid IP — so on every path the
 *    client's own X-Forwarded-For is ignored:
 *      phone → Cloudflare → cloudflared → gateway → backend: CF value
 *      emulator / local tool → gateway → backend: the gateway address
 *      browser → Cloudflare → Next.js → backend: CF value (the frontend
 *        middleware already sets X-Forwarded-For from the same header)
 *  - "x-forwarded-for": the B6 behaviour (right-most untrusted
 *    X-Forwarded-For entry). Only for a deployment with a non-Cloudflare
 *    proxy in front.
 *
 * A request whose socket is NOT a trusted proxy keeps nothing: its
 * CF-Connecting-IP is removed too, so no later code can read it.
 *
 * Residual (same as the frontend middleware's): a process on the host
 * itself can reach the gateway hop and send CF-Connecting-IP. EDGE_AUTH_SECRET
 * closes it once the owner adds a Cloudflare request-header rule that sets
 * X-MM-Edge-Auth to that secret: CF-Connecting-IP is then believed only
 * with the right secret. The header is always removed before anything
 * else sees it. Unset (default): not checked.
 */
export const EDGE_AUTH_HEADER = 'x-mm-edge-auth';

/** Constant-time comparison of the edge secret (hashes first, so lengths never leak). */
function edgeSecretOk(presented: string | string[] | undefined, secret: string): boolean {
  if (typeof presented !== 'string' || presented === '') return false;
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}
export const CLIENT_IP_SOURCES = ['cf-connecting-ip', 'x-forwarded-for'] as const;
export type ClientIpSource = (typeof CLIENT_IP_SOURCES)[number];
export const DEFAULT_CLIENT_IP_SOURCE: ClientIpSource = 'cf-connecting-ip';

export function parseClientIpSource(raw: unknown): ClientIpSource {
  const value = typeof raw === 'string' && raw.trim() !== '' ? raw.trim().toLowerCase() : DEFAULT_CLIENT_IP_SOURCE;
  if (!(CLIENT_IP_SOURCES as readonly string[]).includes(value)) {
    throw new Error(`Invalid CLIENT_IP_SOURCE: expected one of ${CLIENT_IP_SOURCES.join(', ')}.`);
  }
  return value as ClientIpSource;
}

/** Express' compiled `trust proxy` function: (address, hop index) → trusted? */
export type TrustFn = (addr: string, i: number) => boolean;

type HeaderBag = Record<string, string | string[] | undefined>;

/** A single valid IP from a header value, normalised; undefined otherwise. */
function singleIp(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  if (v === '' || v.includes(',')) return undefined;
  return isIP(v) ? normalizeIp(v) : undefined;
}

/**
 * Rewrites the forwarded headers of one request in place (see above).
 * Runs before anything reads req.ip; Express derives req.ip from the
 * headers when it is read.
 */
export function sanitizeForwardedHeaders(
  headers: HeaderBag,
  peer: string | undefined,
  trust: TrustFn,
  source: ClientIpSource,
  edgeSecret?: string,
): void {
  const presented = headers[EDGE_AUTH_HEADER];
  delete headers[EDGE_AUTH_HEADER];
  const trusted = !!peer && trust(peer, 0);
  if (!trusted) {
    delete headers['cf-connecting-ip'];
    return;
  }
  if (source !== 'cf-connecting-ip') return;
  const proven = !edgeSecret || edgeSecretOk(presented, edgeSecret);
  const cf = proven ? singleIp(headers['cf-connecting-ip']) : undefined;
  if (cf) {
    headers['cf-connecting-ip'] = cf;
    headers['x-forwarded-for'] = cf;
  } else {
    delete headers['cf-connecting-ip'];
    delete headers['x-forwarded-for'];
  }
  delete headers['forwarded'];
}

/** Express middleware for sanitizeForwardedHeaders; register right after `trust proxy`. */
export function forwardedHeadersMiddleware(trust: TrustFn, source: ClientIpSource, edgeSecret?: string) {
  const secret = edgeSecret && edgeSecret.trim() !== '' ? edgeSecret : undefined;
  return (req: Request, _res: unknown, next: () => void): void => {
    sanitizeForwardedHeaders(req.headers as HeaderBag, req.socket?.remoteAddress, trust, source, secret);
    next();
  };
}
