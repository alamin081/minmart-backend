import { Transform } from 'class-transformer';

/**
 * Reads a boolean query parameter strictly (T0, ACR-005).
 *
 * `@Type(() => Boolean)` and implicit conversion use `Boolean(value)`, so
 * the strings "false" and "0" became `true`. Only "true" / "1" (or a real
 * `true`) are true here; every other value is false. The raw value is
 * taken from the source object, before any implicit conversion.
 */
export function QueryBoolean(): PropertyDecorator {
  return Transform(({ obj, key }) => {
    const raw: unknown = obj?.[key];
    if (raw === true) return true;
    if (typeof raw === 'string') {
      const v = raw.trim().toLowerCase();
      return v === 'true' || v === '1';
    }
    return false;
  });
}
