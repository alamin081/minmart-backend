/**
 * B7b-2 — security events emitted by the login path and handled
 * asynchronously by SecurityNotificationsListener (notifications module).
 *
 * The login path only emits; it never waits for, or fails because of, a
 * notification. Payloads carry ids, never a phone number, password or token.
 */

export const AUTH_LOGIN_SUCCEEDED = 'auth.login.succeeded';
export const AUTH_LOGIN_FAILURE_SPIKE = 'auth.login.failure_spike';

export interface LoginSucceededEvent {
  userId: number;
  /** the session this login just opened — excluded when looking for earlier ones */
  sessionId: string | null;
  deviceInfo: string | null;
  ipAddress: string | null;
  at: Date;
}

export interface LoginFailureSpikeEvent {
  /** null when the phone number has no account */
  userId: number | null;
  /** failures for this phone number in the current window */
  failures: number;
  ipAddress: string | null;
  at: Date;
}

/** Failure counts (per phone number, per 15-min window) that raise an alert — once each. */
export const FAILURE_ALERT_THRESHOLDS: readonly number[] = [10, 25, 50];
/** The account owner is told once, at this count. */
export const OWNER_ALERT_THRESHOLD = 25;
/** A device not seen in this user's sessions for this long counts as new. */
export const NEW_DEVICE_LOOKBACK_DAYS = 90;
