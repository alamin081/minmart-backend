/**
 * ============================================================
 * B7b-2 — request context (correlation id), 05 §7
 * ============================================================
 *
 * One id per HTTP request, carried through every await by Node's own
 * AsyncLocalStorage (no dependency). It appears in every log line
 * written while the request is handled (ContextLogger), in the
 * X-Request-Id response header and as `requestId` in error bodies — so
 * "I got an error at about 3 pm" becomes a searchable fact while a
 * production 500 still says nothing about its cause.
 *
 * The id is random and carries no information. An inbound X-Request-Id
 * is adopted only if it is a short, plain token (a proxy may already
 * have assigned one); anything else is ignored and a fresh id is made,
 * so a client cannot inject text into the logs through it.
 */

import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';

export interface RequestContext {
  requestId: string;
  /** Cloudflare's ray id, when the request came through Cloudflare. */
  cfRay?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const REQUEST_ID_HEADER = 'X-Request-Id';
const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;
const SAFE_RAY = /^[A-Za-z0-9-]{8,40}$/;

/** The inbound id if it is safe to adopt, otherwise a new UUID. */
export function chooseRequestId(inbound: unknown): string {
  return typeof inbound === 'string' && SAFE_ID.test(inbound) ? inbound : randomUUID();
}

export function safeCfRay(value: unknown): string | undefined {
  return typeof value === 'string' && SAFE_RAY.test(value) ? value : undefined;
}

export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
