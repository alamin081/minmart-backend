import { of, throwError } from 'rxjs';
import { BadRequestException } from '@nestjs/common';
import { LocationService } from '../location.service';
import { RedisCacheService } from '../../redis/redis-cache.service';

describe('LocationService reverseGeocode caching', () => {
  function createInMemoryCache() {
    const map = new Map<string, string>();
    const client = {
      status: 'ready',
      get: jest.fn(async (k: string) => map.get(k) ?? null),
      set: jest.fn(async (k: string, v: string) => {
        map.set(k, v);
        return 'OK';
      }),
      exists: jest.fn(async (k: string) => (map.has(k) ? 1 : 0)),
      unlink: jest.fn(async () => 0),
      scan: jest.fn(async () => ['0', []]),
      ping: jest.fn(async () => 'PONG'),
      quit: jest.fn(async () => 'OK'),
      disconnect: jest.fn(),
    };
    return { map, client, cache: new RedisCacheService(client as never) };
  }

  it('rounds coordinates to 4 decimals (~11m), caches Nominatim result, and preserves exact caller lat/lng', async () => {
    const { cache, map } = createInMemoryCache();
    const http = {
      get: jest.fn(() =>
        of({
          data: {
            display_name: 'Tejgaon, Dhaka, Bangladesh',
            address: { state: 'Dhaka', city: 'Dhaka', suburb: 'Tejgaon', postcode: '1208' },
          },
        }),
      ),
    };

    const service = new LocationService(http as never, {} as never, {} as never, cache);

    const first = await service.reverseGeocode(23.75811, 90.39121);
    const second = await service.reverseGeocode(23.75814, 90.39124);

    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith(
      'https://nominatim.openstreetmap.org/reverse',
      expect.objectContaining({
        timeout: 4_000,
        headers: expect.objectContaining({ 'User-Agent': expect.stringContaining('MinMart-App/1.0') }),
      }),
    );
    expect(map.has('cache:geo:rev:23.7581:90.3912')).toBe(true);
    expect(first.formatted_address).toBe('Tejgaon, Dhaka, Bangladesh');
    expect(second.formatted_address).toBe('Tejgaon, Dhaka, Bangladesh');
    expect(second.latitude).toBe(23.75814);
    expect(second.longitude).toBe(90.39124);
  });

  it('throws BadRequestException on Nominatim failure and does not cache errors', async () => {
    const { cache, map } = createInMemoryCache();
    const http = {
      get: jest.fn(() => throwError(() => new Error('timeout of 4000ms exceeded'))),
    };
    const service = new LocationService(http as never, {} as never, {} as never, cache);

    await expect(service.reverseGeocode(23.75, 90.39)).rejects.toThrow(BadRequestException);
    expect(map.size).toBe(0);
  });
});
