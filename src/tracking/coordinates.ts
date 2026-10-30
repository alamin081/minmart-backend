/**
 * Coordinate bounds and checks, shared by the REST DTO and the
 * WebSocket gateway so both accept exactly the same values.
 *
 * 0 is a valid latitude (the equator) and a valid longitude (the prime
 * meridian); only non-finite numbers and out-of-range values are
 * rejected. tracking_logs stores decimal(10,7), which holds the whole
 * range.
 */

export const LATITUDE_MIN = -90;
export const LATITUDE_MAX = 90;
export const LONGITUDE_MIN = -180;
export const LONGITUDE_MAX = 180;

export function isValidLatitude(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= LATITUDE_MIN &&
    value <= LATITUDE_MAX
  );
}

export function isValidLongitude(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= LONGITUDE_MIN &&
    value <= LONGITUDE_MAX
  );
}
