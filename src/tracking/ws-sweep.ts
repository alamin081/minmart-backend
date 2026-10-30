/**
 * B7 — WebSocket session sweep settings.
 *
 * A tracking socket is re-validated whenever it sends a message, but a
 * silent socket in an order room would keep receiving positions after
 * its session ended. The gateway therefore re-checks every connected
 * socket on a timer. 07 §10.7 requires a revoked socket to be gone
 * within 60 s, so the interval may not exceed MAX_SWEEP_INTERVAL_MS:
 * one interval plus the time the sweep itself takes stays under 60 s.
 */
export const DEFAULT_SWEEP_INTERVAL_MS = 30_000;
export const MIN_SWEEP_INTERVAL_MS = 5_000;
export const MAX_SWEEP_INTERVAL_MS = 50_000;

/** Session ids per query; one query covers every socket up to this many sessions. */
export const SWEEP_QUERY_CHUNK = 1_000;

/** Why the sweep (or a message) ended a socket. Sent to the client; no internals. */
export enum SocketEndReason {
  TOKEN_EXPIRED = 'TOKEN_EXPIRED',
  TOKEN_REVOKED = 'TOKEN_REVOKED',
  SESSION_ENDED = 'SESSION_ENDED',
  UNAUTHENTICATED = 'UNAUTHENTICATED',
}

/**
 * WS_SWEEP_INTERVAL_MS as milliseconds. Unset or empty → 30 s. Anything
 * else must be an integer in [5 s, 50 s]; otherwise this throws, so a
 * typo fails the start-up instead of silently weakening the guarantee.
 */
export function parseSweepIntervalMs(raw: unknown): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_SWEEP_INTERVAL_MS;
  }
  const text = String(raw).trim();
  const ms = Number(text);
  if (!/^\d+$/.test(text) || ms < MIN_SWEEP_INTERVAL_MS || ms > MAX_SWEEP_INTERVAL_MS) {
    throw new Error(
      `Invalid WS_SWEEP_INTERVAL_MS: expected an integer between ${MIN_SWEEP_INTERVAL_MS} and ${MAX_SWEEP_INTERVAL_MS} (ms).`,
    );
  }
  return ms;
}
