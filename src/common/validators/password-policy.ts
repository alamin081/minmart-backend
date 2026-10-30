/**
 * ============================================================
 * B7b-1 — password policy for NEW passwords (GAP-17)
 * ============================================================
 *
 * Applies where a user chooses a password: signup, reset, change.
 *   - at least 8 characters;
 *   - at most 72 BYTES (UTF-8) — bcrypt ignores everything after byte 72,
 *     so a longer password would silently be cut; refusing is honest;
 *   - not on a small built-in list of the most common passwords
 *     (case-insensitive, surrounding spaces ignored).
 *
 * Deliberately NOT applied to login or to "current password": existing
 * accounts with 6–7 character passwords keep working, nobody is forced
 * to reset, and no stored password is touched. Admin temporary passwords
 * (randomBytes(12) → 16 chars) are generated, not validated here.
 * Messages never echo the password.
 */

import { registerDecorator, ValidationOptions } from 'class-validator';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72;
/** Login and current-password still accept what earlier rules allowed. */
export const LEGACY_PASSWORD_MIN_LENGTH = 6;

/** The most-used passwords (public breach-corpus top lists), ≥ 8 characters, plus local variants. */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '12345678', '123456789', '1234567890', '12345678910', '87654321', '11111111', '00000000', '88888888',
  '22222222', '66666666', '99999999', '12341234', '11223344', '12121212', '123123123', '112233445566',
  '147258369', '159753456', '1q2w3e4r', '1q2w3e4r5t', '1qaz2wsx', 'qwertyui', 'qwertyuiop', 'qwerty123',
  'qwerty12', 'asdfghjk', 'asdfghjkl', 'zxcvbnm1', 'zaq12wsx', 'password', 'password1', 'password12',
  'password123', 'password!', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'pass1234', 'iloveyou', 'iloveyou1',
  'sunshine', 'princess', 'football', 'baseball', 'superman', 'whatever', 'trustno1', 'starwars',
  'computer', 'internet', 'welcome1', 'welcome123', 'letmein1', 'abcd1234', 'abc12345', 'abcdefgh',
  'aa123456', 'a1234567', 'admin123', 'admin1234', 'administrator', 'changeme', 'default1', 'secret123',
  'master123', 'michael1', 'jennifer', 'charlie1', 'liverpool', 'chelsea1', 'arsenal1', 'manchester',
  'bangladesh', 'bangladesh1', 'dhaka123', 'bangla123', 'minmart', 'minmart1', 'minmart12', 'minmart123',
  'shopping', 'shopping1', 'qwer1234', 'asdf1234', 'zxcv1234', 'test1234', 'testtest', 'user1234',
  'login123', 'mypassword', 'newpassword', 'password2024', 'password2025', 'password2026',
]);

export function isCommonPassword(value: string): boolean {
  return COMMON_PASSWORDS.has(value.trim().toLowerCase());
}

/** The first rule a candidate password breaks, or null. */
export function passwordPolicyError(value: unknown): string | null {
  if (typeof value !== 'string') return 'Password must be text';
  if (value.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  if (Buffer.byteLength(value, 'utf8') > PASSWORD_MAX_BYTES) {
    return `Password must be at most ${PASSWORD_MAX_BYTES} bytes (about ${PASSWORD_MAX_BYTES} letters; fewer for non-Latin text)`;
  }
  if (isCommonPassword(value)) return 'This password is too common. Please choose a less predictable one';
  return null;
}

/** class-validator decorator for a NEW password field. */
export function IsAcceptablePassword(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isAcceptablePassword',
      target: target.constructor,
      propertyName: propertyName as string,
      options,
      validator: {
        validate: (value: unknown) => passwordPolicyError(value) === null,
        defaultMessage: (args) => passwordPolicyError(args?.value) ?? 'Invalid password',
      },
    });
  };
}
