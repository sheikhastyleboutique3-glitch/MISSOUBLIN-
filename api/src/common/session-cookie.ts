/**
 * Refresh tokens in an httpOnly cookie, which page scripts cannot read (gap 25).
 * - A screen asks for it by sending `X-App: backoffice | shop | merchant | driver`. Each app has its own cookie, so the four apps
 *   on one phone keep separate sign-ins. Then the refresh token is NOT in the answer body at all.
 * - Without the header (scripts, tests, older clients) the token travels in the body as before.
 * - The cookie is only sent to /v1/auth, is SameSite=Strict, and refresh needs the X-App header too: another site can neither
 *   read it nor use it (a cross-site page cannot add that header without CORS, which the API never allows).
 * - Back office: a browser-session cookie (closing the browser signs out). Apps: kept 30 days so an installed app stays signed in.
 * - Secure (https only) unless COOKIE_SECURE=false, for a plain-http trial on a local network.
 */
export const APPS = ['backoffice', 'shop', 'merchant', 'driver'] as const;
export type App = (typeof APPS)[number];
const MAX_AGE_S = 30 * 86400;

export function appOf(header: unknown): App | null {
  const v = Array.isArray(header) ? header[0] : header;
  return (APPS as readonly string[]).includes(String(v)) ? (v as App) : null;
}
export const cookieName = (app: App) => `msb_rt_${app}`;

export function readCookie(req: any, name: string): string | undefined {
  for (const part of String(req.headers?.cookie ?? '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    if (part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; } }
  }
  return undefined;
}

function attrs(app: App, maxAge: number | null) {
  const secure = process.env.COOKIE_SECURE === 'false' ? '' : '; Secure';
  return `; Path=/v1/auth; HttpOnly; SameSite=Strict${secure}${maxAge === null ? '' : `; Max-Age=${maxAge}`}`;
}
export function setRefreshCookie(res: any, app: App, token: string) {
  res.append('Set-Cookie', `${cookieName(app)}=${encodeURIComponent(token)}${attrs(app, app === 'backoffice' ? null : MAX_AGE_S)}`);
}
export function clearRefreshCookie(res: any, app: App) { res.append('Set-Cookie', `${cookieName(app)}=${attrs(app, 0)}`); }
