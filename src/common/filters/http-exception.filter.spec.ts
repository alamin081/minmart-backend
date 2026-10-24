/**
 * ============================================================
 * GAP-02 — stack traces must never reach the client
 * ============================================================
 *
 * The filter is exercised directly with a fake ArgumentsHost, so the
 * assertions are on the exact JSON body sent to the client.
 */

import { ArgumentsHost, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { GlobalExceptionFilter } from './http-exception.filter';

interface CapturedResponse {
  status: number;
  body: Record<string, unknown>;
}

function makeHost(url = '/api/v1/orders', method = 'GET') {
  const captured: CapturedResponse = { status: 0, body: {} };

  const response = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      captured.body = payload;
      return this;
    },
  };

  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ url, method }),
    }),
  } as unknown as ArgumentsHost;

  return { host, captured };
}

/** A stack string distinctive enough to find anywhere in the payload. */
const SECRET_PATH = '/app/src/payments/payments.service.ts:114:27';

function errorWithStack(message: string): Error {
  const error = new Error(message);
  error.stack = `Error: ${message}\n    at PaymentsService.handleSuccess (${SECRET_PATH})`;
  return error;
}

describe('GlobalExceptionFilter — GAP-02', () => {
  const originalEnv = process.env.NODE_ENV;
  let filter: GlobalExceptionFilter;

  beforeEach(() => {
    filter = new GlobalExceptionFilter();
    // Silence the deliberate error logging.
    jest.spyOn(filter['logger'], 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  describe.each(['production', 'staging', 'test'])('in %s', (env) => {
    beforeEach(() => {
      process.env.NODE_ENV = env;
    });

    it('omits the stack key entirely from an unhandled error', () => {
      const { host, captured } = makeHost();
      filter.catch(errorWithStack('connect ECONNREFUSED 10.0.0.5:5432'), host);

      expect(captured.body).not.toHaveProperty('stack');
      expect(JSON.stringify(captured.body)).not.toContain(SECRET_PATH);
    });

    it('replaces the raw error message with a generic one', () => {
      const { host, captured } = makeHost();
      filter.catch(
        errorWithStack('duplicate key value violates unique constraint "REL_b2f7b823"'),
        host,
      );

      expect(captured.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(captured.body.message).toBe('Internal server error');
      // The constraint name is a database detail — it must not leak.
      expect(JSON.stringify(captured.body)).not.toContain('REL_b2f7b823');
      expect(JSON.stringify(captured.body)).not.toContain('duplicate key');
    });

    it('leaks nothing from a thrown non-Error value', () => {
      const { host, captured } = makeHost();
      filter.catch({ secret: SECRET_PATH }, host);

      expect(captured.body).not.toHaveProperty('stack');
      expect(JSON.stringify(captured.body)).not.toContain(SECRET_PATH);
      expect(captured.body.message).toBe('Internal server error');
    });

    it('still returns our own HttpException messages unchanged', () => {
      const { host, captured } = makeHost();
      filter.catch(new BadRequestException('Payment validation failed'), host);

      expect(captured.status).toBe(HttpStatus.BAD_REQUEST);
      expect(captured.body.message).toBe('Payment validation failed');
      expect(captured.body).not.toHaveProperty('stack');
    });

    it('omits the stack even when an HttpException carries one', () => {
      const { host, captured } = makeHost();
      const exception = new HttpException('Forbidden', HttpStatus.FORBIDDEN);
      exception.stack = `HttpException: Forbidden\n    at ${SECRET_PATH}`;

      filter.catch(exception, host);

      expect(captured.body).not.toHaveProperty('stack');
      expect(JSON.stringify(captured.body)).not.toContain(SECRET_PATH);
    });
  });

  describe('in development', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'development';
    });

    it('includes the stack so developers can debug', () => {
      const { host, captured } = makeHost();
      filter.catch(errorWithStack('boom'), host);

      expect(captured.body.stack).toContain(SECRET_PATH);
    });

    it('includes the real error message', () => {
      const { host, captured } = makeHost();
      filter.catch(errorWithStack('connection refused'), host);

      expect(captured.body.message).toBe('connection refused');
    });
  });

  describe('response contract is preserved', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
    });

    it('keeps the standard envelope', () => {
      const { host, captured } = makeHost('/api/v1/users');
      filter.catch(new BadRequestException('Bad input'), host);

      expect(captured.body).toMatchObject({
        success: false,
        message: 'Bad input',
        errorCode: '400',
        data: null,
        path: '/api/v1/users',
      });
      expect(typeof captured.body.timestamp).toBe('string');
    });

    it('preserves class-validator error arrays', () => {
      const { host, captured } = makeHost();
      filter.catch(
        new BadRequestException({ message: ['limit must not be greater than 100'] }),
        host,
      );

      expect(captured.body.message).toBe('Validation failed');
      expect(captured.body.errors).toEqual(['limit must not be greater than 100']);
    });

    it('preserves code and details supplied by our own exceptions', () => {
      const { host, captured } = makeHost();
      filter.catch(
        new BadRequestException({
          message: 'Out of stock',
          code: 'INSUFFICIENT_STOCK',
          details: { variantId: 5 },
        }),
        host,
      );

      expect(captured.body.message).toBe('Out of stock');
      expect(captured.body.code).toBe('INSUFFICIENT_STOCK');
      expect(captured.body.details).toEqual({ variantId: 5 });
    });
  });

  describe('server-side logging is not weakened', () => {
    it('logs the full stack even while withholding it from the client', () => {
      process.env.NODE_ENV = 'production';
      const spy = jest
        .spyOn(filter['logger'], 'error')
        .mockImplementation(() => undefined);

      const { host, captured } = makeHost('/api/v1/orders', 'POST');
      filter.catch(errorWithStack('kaboom'), host);

      expect(spy).toHaveBeenCalledTimes(1);
      const [summary, stack] = spy.mock.calls[0];
      expect(String(summary)).toContain('POST /api/v1/orders');
      expect(String(summary)).toContain('kaboom');
      expect(String(stack)).toContain(SECRET_PATH);

      // ...and none of it reached the client.
      expect(JSON.stringify(captured.body)).not.toContain(SECRET_PATH);
    });
  });
});
