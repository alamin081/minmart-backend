import {
  resolveSortColumn,
  ORDER_SORT_COLUMNS,
  USER_SORT_COLUMNS,
  SESSION_SORT_COLUMNS,
} from './sort.helper';

describe('resolveSortColumn', () => {
  it('returns the requested column when it is whitelisted', () => {
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, 'order_number', 'created_at')).toBe('order_number');
    expect(resolveSortColumn(USER_SORT_COLUMNS, 'email', 'created_at')).toBe('email');
    expect(resolveSortColumn(SESSION_SORT_COLUMNS, 'last_active_at', 'created_at')).toBe('last_active_at');
  });

  it('falls back when the column is not whitelisted', () => {
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, 'password', 'created_at')).toBe('created_at');
    expect(resolveSortColumn(USER_SORT_COLUMNS, 'refresh_token', 'created_at')).toBe('created_at');
  });

  it('falls back for undefined, null and empty input', () => {
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, undefined, 'created_at')).toBe('created_at');
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, null, 'created_at')).toBe('created_at');
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, '', 'created_at')).toBe('created_at');
  });

  // The whole point of the helper: nothing that is not an exact
  // whitelist entry may ever be handed to .orderBy().
  it.each([
    'id;DROP TABLE users',
    'id; DROP TABLE users; --',
    "id' OR '1'='1",
    'created_at, (SELECT password FROM users LIMIT 1)',
    'created_at--',
    '(CASE WHEN (SELECT 1)=1 THEN id ELSE order_number END)',
    'created_at ASC, password DESC',
    'CREATED_AT',
    ' created_at',
    'created_at ',
  ])('neutralises injection attempt: %s', (attempt) => {
    const resolved = resolveSortColumn(ORDER_SORT_COLUMNS, attempt, 'created_at');
    expect(resolved).toBe('created_at');
    expect(ORDER_SORT_COLUMNS).toContain(resolved);
  });

  it('only ever returns a value from the whitelist', () => {
    const inputs = [...ORDER_SORT_COLUMNS, 'bogus', 'id;--', undefined, null, ''];
    for (const input of inputs) {
      expect(ORDER_SORT_COLUMNS).toContain(
        resolveSortColumn(ORDER_SORT_COLUMNS, input, 'created_at'),
      );
    }
  });

  it('does not treat inherited Object properties as whitelisted', () => {
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, 'constructor', 'created_at')).toBe('created_at');
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, '__proto__', 'created_at')).toBe('created_at');
    expect(resolveSortColumn(ORDER_SORT_COLUMNS, 'toString', 'created_at')).toBe('created_at');
  });
});

describe('sort whitelists', () => {
  it('never expose sensitive user columns', () => {
    for (const sensitive of [
      'password',
      'refresh_token',
      'password_reset_token',
      'password_reset_expires',
    ]) {
      expect(USER_SORT_COLUMNS as readonly string[]).not.toContain(sensitive);
    }
  });

  it('never expose session secrets', () => {
    expect(SESSION_SORT_COLUMNS as readonly string[]).not.toContain('refresh_token_hash');
  });
});
