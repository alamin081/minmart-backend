/**
 * B7b-1 — password policy for NEW passwords (GAP-17), through the real
 * DTOs and the app's ValidationPipe settings. Login and current-password
 * keep accepting 6+ characters, so no existing user is locked out.
 */

import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { SignupDto } from '../dto/signup.dto';
import { ResetPasswordDto } from '../dto/reset-password.dto';
import { ChangePasswordDto } from '../dto/change-password.dto';
import { LoginDto } from '../dto/login.dto';
import {
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  isCommonPassword,
  passwordPolicyError,
} from '../../common/validators/password-policy';
import { generateTemporaryPassword } from '../account-recovery.service';

// main.ts settings
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
const validate = (cls: unknown, body: object) => pipe.transform(body, { type: 'body', metatype: cls as never });
const messages = async (cls: unknown, body: object): Promise<string[]> => {
  try {
    await validate(cls, body);
    return [];
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return ((e as BadRequestException).getResponse() as { message: string[] }).message;
  }
};

const GOOD = 'Kh4la-Rice-Dhaka';
const PHONE = '01712345678';
const forms = [
  ['signup', SignupDto, (p: string) => ({ phone: PHONE, password: p })],
  ['reset', ResetPasswordDto, (p: string) => ({ email: 'a@example.com', token: 't', new_password: p })],
  ['change', ChangePasswordDto, (p: string) => ({ current_password: 'old-pass', new_password: p })],
] as const;

describe.each(forms)('%s: new password policy', (_name, Dto, body) => {
  it('accepts a sound 8+ character password', async () => {
    expect(await messages(Dto, body(GOOD))).toEqual([]);
    expect(await messages(Dto, body('abcd-123'))).toEqual([]); // exactly 8
  });

  it.each(['', 'a', 'abc123', 'Abc-123'])('refuses %p (under 8 characters)', async (p) => {
    const m = await messages(Dto, body(p));
    expect(m.length).toBeGreaterThan(0);
  });

  it('accepts exactly 72 bytes; refuses 73', async () => {
    expect(await messages(Dto, body('x'.repeat(71) + '!'))).toEqual([]);
    expect((await messages(Dto, body('x'.repeat(73)))).join()).toMatch(/at most 72 bytes/);
  });

  it('counts BYTES: 25 Bangla letters (75 bytes) are refused — bcrypt would silently cut them', async () => {
    const bangla = 'অ'.repeat(25); // 3 bytes each in UTF-8
    expect(Buffer.byteLength(bangla)).toBe(75);
    expect((await messages(Dto, body(bangla))).join()).toMatch(/at most 72 bytes/);
    expect(await messages(Dto, body('অ'.repeat(24)))).toEqual([]); // 72 bytes
  });

  it.each(['password', 'Password123', '12345678', 'qwertyuiop', ' MinMart123 ', 'bangladesh', 'P@ssw0rd'])(
    'refuses the common password %p (case- and space-insensitive)',
    async (p) => {
      expect((await messages(Dto, body(p))).join()).toMatch(/too common/);
    },
  );

  it('error messages never contain the password', async () => {
    const secret = 'Secret-Value-Zz';
    for (const p of [secret.slice(0, 5), secret + 'x'.repeat(70)]) {
      expect(JSON.stringify(await messages(Dto, body(p)))).not.toContain(secret.slice(0, 5));
    }
  });
});

describe('existing users are not locked out', () => {
  it('login still accepts a 6- or 7-character password (validation only checks ≥ 6)', async () => {
    expect(await messages(LoginDto, { phone: PHONE, password: 'abc123' })).toEqual([]);
    expect(await messages(LoginDto, { phone: PHONE, password: 'abc1234' })).toEqual([]);
  });

  it('login accepts a common password (it may be an old account\'s real password)', async () => {
    expect(await messages(LoginDto, { phone: PHONE, password: 'password' })).toEqual([]);
  });

  it('change-password accepts an old 6-character CURRENT password', async () => {
    expect(await messages(ChangePasswordDto, { current_password: 'abc123', new_password: GOOD })).toEqual([]);
  });

  it('change-password accepts a 72-character current password (one chosen under the new policy)', async () => {
    expect(await messages(ChangePasswordDto, { current_password: 'y'.repeat(72), new_password: GOOD })).toEqual([]);
  });
});

describe('admin temporary passwords are unchanged and pass the policy', () => {
  it('16 random base64url characters, never common', () => {
    for (let i = 0; i < 50; i++) {
      const p = generateTemporaryPassword();
      expect(p).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(passwordPolicyError(p)).toBeNull();
    }
  });
});

describe('policy helpers', () => {
  it('constants', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(8);
    expect(PASSWORD_MAX_BYTES).toBe(72);
  });
  it('isCommonPassword is case/space-insensitive', () => {
    expect(isCommonPassword('  PASSWORD123 ')).toBe(true);
    expect(isCommonPassword(GOOD)).toBe(false);
  });
  it('non-strings are refused', () => {
    expect(passwordPolicyError(12345678)).toBe('Password must be text');
  });
});
