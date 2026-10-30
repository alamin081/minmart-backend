import { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/**
 * B3 — exact-origin CORS.
 *
 * The web app is same-origin through the Next.js proxy, so CORS is a
 * second line, but with `credentials: true` it must name one origin and
 * never reflect an arbitrary one. A request from any other origin gets
 * no Access-Control-Allow-Origin header, so the browser refuses to let
 * the page read the response.
 */

/** FRONTEND_URL as a bare origin. Throws on `*`, a path, or a non-http(s) URL. */
export function parseFrontendOrigin(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid FRONTEND_URL: expected an origin such as https://demo.example.com');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== value) {
    throw new Error('Invalid FRONTEND_URL: expected a bare origin (scheme://host[:port], no path or trailing slash)');
  }
  return url.origin;
}

export function corsOptions(allowedOrigin: string): CorsOptions {
  return {
    origin: (origin, callback) => callback(null, origin === allowedOrigin),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  };
}
