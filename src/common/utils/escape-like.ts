/**
 * Escapes user text for a SQL LIKE / ILIKE pattern (ACR-022 / T-SEC-022).
 *
 * PostgreSQL's LIKE treats `%` and `_` as wildcards and `\` as the default
 * escape character, so each of them is prefixed with `\`. Without this, a
 * search for "%" matched every product and "FRESH_MILK" matched "Fresh Milk".
 * Use it for the user's part only: `%${escapeLike(text)}%`.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
