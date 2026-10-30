import { ConsoleLogger, LogLevel } from '@nestjs/common';
import { currentRequestContext } from '../request-context/request-context';

/**
 * B7b-2: Nest's own console logger, unchanged in format, with the
 * request's correlation id put in front of every message logged while a
 * request is being handled: `[req:<id>]` (plus `[cf:<ray>]` behind
 * Cloudflare). Lines logged outside a request (startup, timers) are
 * exactly as before.
 */
export class ContextLogger extends ConsoleLogger {
  protected printMessages(
    messages: unknown[],
    context?: string,
    logLevel?: LogLevel,
    writeStreamType?: 'stdout' | 'stderr',
    errorStack?: unknown,
  ): void {
    const ctx = currentRequestContext();
    if (ctx) {
      const tag = `[req:${ctx.requestId}]${ctx.cfRay ? ` [cf:${ctx.cfRay}]` : ''} `;
      messages = messages.map((m) => (typeof m === 'string' ? tag + m : m));
    }
    super.printMessages(messages, context, logLevel, writeStreamType, errorStack);
  }
}
