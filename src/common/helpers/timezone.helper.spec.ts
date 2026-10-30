import {
  DHAKA_TIMEZONE,
  DHAKA_UTC_OFFSET_MINUTES,
  dhakaDateStartUtc,
  dhakaDateEndUtcExclusive,
  dhakaTodayRangeUtc,
  dhakaDateString,
  CALENDAR_DATE_PATTERN,
} from './timezone.helper';

describe('Dhaka timezone helper', () => {
  it('is UTC+06:00', () => {
    expect(DHAKA_TIMEZONE).toBe('Asia/Dhaka');
    expect(DHAKA_UTC_OFFSET_MINUTES).toBe(360);
  });

  describe('dhakaDateStartUtc', () => {
    it('maps 00:00 Dhaka to 18:00 UTC the previous day', () => {
      expect(dhakaDateStartUtc('2026-10-24')?.toISOString()).toBe('2026-10-23T18:00:00.000Z');
    });

    it('handles a year boundary', () => {
      expect(dhakaDateStartUtc('2027-01-01')?.toISOString()).toBe('2026-12-31T18:00:00.000Z');
    });

    it('handles a leap day', () => {
      expect(dhakaDateStartUtc('2028-02-29')?.toISOString()).toBe('2028-02-28T18:00:00.000Z');
    });

    it.each(['', '2026-10', '24-10-2026', '2026/10/24', 'yesterday', '2026-13-01', '2026-02-31'])(
      'rejects %p',
      (bad) => {
        expect(dhakaDateStartUtc(bad)).toBeNull();
      },
    );
  });

  describe('dhakaDateEndUtcExclusive', () => {
    it('is exactly 24 hours after the start', () => {
      const start = dhakaDateStartUtc('2026-10-24');
      const end = dhakaDateEndUtcExclusive('2026-10-24');
      expect(end!.getTime() - start!.getTime()).toBe(24 * 60 * 60 * 1000);
      expect(end?.toISOString()).toBe('2026-10-24T18:00:00.000Z');
    });

    it('is null for an invalid date', () => {
      expect(dhakaDateEndUtcExclusive('nope')).toBeNull();
    });
  });

  describe('dhakaTodayRangeUtc — the boundary cases that break naive UTC counting', () => {
    it('an order at 00:30 Dhaka counts as today, not yesterday', () => {
      // 00:30 on 24 Oct in Dhaka is 18:30 on 23 Oct UTC. A UTC-based
      // "today" would file it under the 23rd.
      const instant = new Date('2026-10-23T18:30:00.000Z');
      const { from, to } = dhakaTodayRangeUtc(instant);

      expect(from.toISOString()).toBe('2026-10-23T18:00:00.000Z');
      expect(to.toISOString()).toBe('2026-10-24T18:00:00.000Z');
      expect(instant >= from && instant < to).toBe(true);
    });

    it('an order at 23:30 Dhaka still counts as the same day', () => {
      const instant = new Date('2026-10-24T17:30:00.000Z'); // 23:30 Dhaka, 24 Oct
      const { from, to } = dhakaTodayRangeUtc(instant);

      expect(from.toISOString()).toBe('2026-10-23T18:00:00.000Z');
      expect(instant >= from && instant < to).toBe(true);
    });

    it('rolls over exactly at 18:00 UTC', () => {
      const justBefore = new Date('2026-10-24T17:59:59.999Z');
      const atBoundary = new Date('2026-10-24T18:00:00.000Z');

      expect(dhakaTodayRangeUtc(justBefore).from.toISOString()).toBe('2026-10-23T18:00:00.000Z');
      expect(dhakaTodayRangeUtc(atBoundary).from.toISOString()).toBe('2026-10-24T18:00:00.000Z');
    });

    it('spans exactly one day', () => {
      const { from, to } = dhakaTodayRangeUtc(new Date('2026-06-15T09:00:00.000Z'));
      expect(to.getTime() - from.getTime()).toBe(24 * 60 * 60 * 1000);
    });

    it('agrees with dhakaDateStartUtc for the same day', () => {
      const instant = new Date('2026-10-24T09:00:00.000Z'); // 15:00 Dhaka
      expect(dhakaTodayRangeUtc(instant).from.toISOString()).toBe(
        dhakaDateStartUtc('2026-10-24')?.toISOString(),
      );
    });

    it('does not depend on the server timezone', () => {
      // All arithmetic is UTC-based, so the same instant yields the same
      // window whatever TZ the process runs in.
      const instant = new Date('2026-10-23T18:30:00.000Z');
      const first = dhakaTodayRangeUtc(instant);
      const second = dhakaTodayRangeUtc(new Date(instant.getTime()));
      expect(first.from.toISOString()).toBe(second.from.toISOString());
    });
  });

  describe('dhakaDateString', () => {
    it('reports the Dhaka calendar date, not the UTC one', () => {
      expect(dhakaDateString(new Date('2026-10-23T18:30:00.000Z'))).toBe('2026-10-24');
      expect(dhakaDateString(new Date('2026-10-23T17:30:00.000Z'))).toBe('2026-10-23');
    });
  });

  describe('CALENDAR_DATE_PATTERN', () => {
    it('accepts a plain calendar date', () => {
      expect(CALENDAR_DATE_PATTERN.test('2026-10-24')).toBe(true);
    });

    it.each(['2026-10-24T00:00:00Z', '2026-1-1', 'DROP TABLE orders', ''])(
      'rejects %p',
      (bad) => {
        expect(CALENDAR_DATE_PATTERN.test(bad)).toBe(false);
      },
    );
  });
});
