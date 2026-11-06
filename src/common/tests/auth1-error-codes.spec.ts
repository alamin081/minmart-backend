/**
 * AUTH-1 (E14) — the `code` field of the error envelope.
 */

import {
  ArgumentsHost,
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { GlobalExceptionFilter } from '../filters/http-exception.filter';
import { ErrorCode, coded } from '../errors/error-codes';
import { MustChangePasswordGuard, PASSWORD_CHANGE_REQUIRED } from '../guards/must-change-password.guard';
import { LoginRateLimitedException } from '../../authentication/login-attempts.service';

function run(exception: unknown) {
  const json = jest.fn();
  const res = { status: jest.fn(() => ({ json })) };
  const host = {
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'POST', url: '/api/v1/auth/login' }) }),
  } as unknown as ArgumentsHost;
  new GlobalExceptionFilter().catch(exception, host);
  return json.mock.calls[0][0] as Record<string, unknown>;
}

describe('error envelope codes', () => {
  it('an explicit code is passed through and the message is unchanged', () => {
    const body = run(new UnauthorizedException(coded('Invalid phone or password', ErrorCode.INVALID_CREDENTIALS)));
    expect(body).toMatchObject({ success: false, message: 'Invalid phone or password', code: 'INVALID_CREDENTIALS', errorCode: '401' });
  });

  it('every 429 without a code becomes RATE_LIMITED', () => {
    expect(run(new HttpException('ThrottlerException: Too Many Requests', HttpStatus.TOO_MANY_REQUESTS)).code).toBe('RATE_LIMITED');
    expect(run(new LoginRateLimitedException(3))).toMatchObject({ message: 'LOGIN_RATE_LIMITED', code: 'RATE_LIMITED' });
    expect(run(new HttpException('REFRESH_RATE_LIMITED', HttpStatus.TOO_MANY_REQUESTS))).toMatchObject({ message: 'REFRESH_RATE_LIMITED', code: 'RATE_LIMITED' });
  });

  it('class-validator errors become VALIDATION_FAILED, with the errors list kept', () => {
    const body = run(new BadRequestException(['phone must be a string']));
    expect(body).toMatchObject({ message: 'Validation failed', code: 'VALIDATION_FAILED', errors: ['phone must be a string'] });
  });

  it('an ordinary error without a code still has no code key', () => {
    expect('code' in run(new BadRequestException('Current password is incorrect'))).toBe(false);
  });

  it('codes are unique strings equal to their names', () => {
    for (const [k, v] of Object.entries(ErrorCode)) expect(v).toBe(k);
  });
});

describe('PASSWORD_CHANGE_REQUIRED carries its code', () => {
  it('403 with message and code PASSWORD_CHANGE_REQUIRED', async () => {
    const guard = new MustChangePasswordGuard(
      { getAllAndOverride: () => false } as never,
      { mustChangePassword: async () => true } as never,
    );
    const ctx = {
      getType: () => 'http',
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ user: { sub: 1 } }) }),
    } as unknown as ExecutionContext;
    const err = await guard.canActivate(ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toEqual({ message: PASSWORD_CHANGE_REQUIRED, code: 'PASSWORD_CHANGE_REQUIRED' });
  });
});
