/**
 * AUTH-1 — X-Client-Platform / X-App-Version parsing, device labels (E18),
 * and the platform-specific session row (lifetimes, app_version).
 */

import { Request } from 'express';
import {
  WEB_CLIENT,
  deviceLabel,
  isMobilePlatform,
  parseAppVersion,
  parsePlatform,
  resolveClientContext,
} from '../client-platform';
import { SessionDeviceType } from '../../sessions/session.constants';
import { SessionsService } from '../../sessions/sessions.service';

const req = (headers: Record<string, string>) => ({ headers }) as unknown as Request;

describe('client platform', () => {
  it.each([
    ['android', SessionDeviceType.ANDROID],
    ['ANDROID', SessionDeviceType.ANDROID],
    [' ios ', SessionDeviceType.IOS],
    ['web', SessionDeviceType.WEB],
    ['windows', SessionDeviceType.WEB],
    ['', SessionDeviceType.WEB],
  ])('X-Client-Platform %p → %s', (raw, expected) => {
    expect(parsePlatform(raw.trim())).toBe(expected);
    expect(resolveClientContext(req({ 'x-client-platform': raw })).platform).toBe(expected);
  });

  it('no header → web (the behaviour before AUTH-1)', () => {
    expect(resolveClientContext(req({}))).toEqual(WEB_CLIENT);
  });

  it.each([['0.1.0', '0.1.0'], ['1.2.0-beta.3+45', '1.2.0-beta.3+45'], ['', null], ['1 2', null], ['<script>', null], ['x'.repeat(33), null]])(
    'X-App-Version %p → %p',
    (raw, expected) => {
      expect(parseAppVersion(raw)).toBe(expected);
    },
  );

  it('isMobilePlatform', () => {
    expect(isMobilePlatform(SessionDeviceType.ANDROID)).toBe(true);
    expect(isMobilePlatform(SessionDeviceType.IOS)).toBe(true);
    expect(isMobilePlatform(SessionDeviceType.WEB)).toBe(false);
    expect(isMobilePlatform(null)).toBe(false);
  });
});

describe('device label (E18)', () => {
  const android = { platform: SessionDeviceType.ANDROID, appVersion: '0.1.0' };
  it('mobile platform → "MinMart <Platform> <version>"', () => {
    expect(deviceLabel(android, 'okhttp/4.12.0')).toBe('MinMart Android 0.1.0');
    expect(deviceLabel({ platform: SessionDeviceType.IOS, appVersion: null }, 'X CFNetwork/1494')).toBe('MinMart iOS');
  });
  it('okhttp / CFNetwork without the header → a generic app label, not "Unknown Browser"', () => {
    expect(deviceLabel(WEB_CLIENT, 'okhttp/4.12.0')).toBe('Android app');
    expect(deviceLabel(WEB_CLIENT, 'MinMart/1 CFNetwork/1494.0.7 Darwin/23.4.0')).toBe('iOS app');
  });
  it('browsers keep the old label', () => {
    expect(deviceLabel(WEB_CLIENT, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36')).toBe('Chrome 130 on Windows NT 10.0');
    expect(deviceLabel(WEB_CLIENT, undefined)).toBe('Unknown Device');
  });
});

describe('SessionsService.createSession — platform lifetimes and app_version', () => {
  function service() {
    const query = jest.fn().mockResolvedValue([]);
    const repo = { find: jest.fn().mockResolvedValue([]), query };
    const svc = new SessionsService(repo as never, {} as never, { get: () => 5 } as never);
    return { svc, query };
  }
  const base = { sessionId: '7b1c5e2a-0000-4000-8000-000000000001', userId: 1, refreshToken: 'rt', deviceInfo: 'x', ipAddress: null };

  it('android: 30 d idle / 90 d absolute, app_version stored', async () => {
    const { svc, query } = service();
    await svc.createSession({ ...base, deviceType: SessionDeviceType.ANDROID, appVersion: '0.1.0' });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('"app_version"');
    expect(params[5]).toBe('android');
    expect(params[6]).toBe(30);
    expect(params[7]).toBe(90);
    expect(params[8]).toBe('0.1.0');
  });

  it('web: 7 d / 30 d, app_version null', async () => {
    const { svc, query } = service();
    await svc.createSession({ ...base, deviceType: SessionDeviceType.WEB });
    const params = query.mock.calls[0][1];
    expect(params.slice(5)).toEqual(['web', 7, 30, null]);
  });
});
