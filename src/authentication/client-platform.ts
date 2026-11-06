/**
 * ============================================================
 * AUTH-1 — which client is calling (audit E1, E18)
 * ============================================================
 *
 * Design: 06-WEB-MOBILE-INTEGRATION.md §5. The mobile app sends
 *   X-Client-Platform: android | ios
 *   X-App-Version:     e.g. 0.1.0
 * on every request. A missing or unknown platform is `web`, the
 * behaviour before AUTH-1.
 *
 * The header only chooses the platform of a NEW session (login, signup).
 * It never changes how an existing session is treated: refresh, the
 * transport rules and the lifetimes follow the session's stored
 * device_type. A web session therefore cannot become "mobile" by sending
 * the header later.
 */

import { Request } from 'express';
import { SessionDeviceType } from '../sessions/session.constants';

export const CLIENT_PLATFORM_HEADER = 'x-client-platform';
export const APP_VERSION_HEADER = 'x-app-version';

/** Letters, digits and . _ + - only, up to 32 characters ("0.1.0", "1.2.0-beta.3+45"). */
const APP_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/;

export interface ClientContext {
  platform: SessionDeviceType;
  /** Validated X-App-Version, or null when absent or malformed. */
  appVersion: string | null;
}

export const WEB_CLIENT: ClientContext = Object.freeze({ platform: SessionDeviceType.WEB, appVersion: null });

export function isMobilePlatform(platform: SessionDeviceType | null | undefined): boolean {
  return platform === SessionDeviceType.ANDROID || platform === SessionDeviceType.IOS;
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === 'string' ? v.trim() : undefined;
}

export function parsePlatform(raw: string | undefined): SessionDeviceType {
  switch (raw?.toLowerCase()) {
    case 'android':
      return SessionDeviceType.ANDROID;
    case 'ios':
      return SessionDeviceType.IOS;
    default:
      return SessionDeviceType.WEB;
  }
}

export function parseAppVersion(raw: string | undefined): string | null {
  return raw && APP_VERSION_RE.test(raw) ? raw : null;
}

export function resolveClientContext(req: Request): ClientContext {
  return {
    platform: parsePlatform(header(req, CLIENT_PLATFORM_HEADER)),
    appVersion: parseAppVersion(header(req, APP_VERSION_HEADER)),
  };
}

const PLATFORM_LABEL: Record<SessionDeviceType, string> = {
  [SessionDeviceType.WEB]: 'Web',
  [SessionDeviceType.ANDROID]: 'Android',
  [SessionDeviceType.IOS]: 'iOS',
};

/**
 * The device label stored on the session and shown in the session list
 * and new-device alerts (E18).
 *
 *   mobile platform            → "MinMart Android 0.1.0" (version if valid)
 *   okhttp / CFNetwork, no hdr → "Android app" / "iOS app"
 *   anything else              → "Chrome 130 on Windows NT 10.0"
 */
export function deviceLabel(client: ClientContext, userAgent: string | undefined): string {
  if (isMobilePlatform(client.platform)) {
    return ['MinMart', PLATFORM_LABEL[client.platform], client.appVersion].filter(Boolean).join(' ');
  }
  if (!userAgent) return 'Unknown Device';
  if (/\bokhttp\//i.test(userAgent)) return 'Android app';
  if (/\bCFNetwork\//i.test(userAgent)) return 'iOS app';
  const browser = userAgent.match(/(Chrome|Firefox|Safari|Edge|Opera|MSIE|Trident)[\/\s](\d+)/i);
  const os = userAgent.match(/(Windows NT|Mac OS X|Linux|Android|iOS)[\s\/]?([0-9._]*)/i);
  const browserName = browser ? `${browser[1]} ${browser[2]}` : 'Unknown Browser';
  const osName = os ? `${os[1]} ${os[2]}`.trim() : 'Unknown OS';
  return `${browserName} on ${osName}`;
}
