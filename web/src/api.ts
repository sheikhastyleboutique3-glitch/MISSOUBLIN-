/**
 * The only door to the API. The browser always calls the SAME origin (/v1/...), so no secrets or tokens travel across sites.
 * - The access token lives in memory only. The refresh token is kept in sessionStorage so a page reload in the same tab stays signed in;
 *   closing the tab ends it. (An httpOnly cookie would be stronger; see docs/gaps.md.)
 * - Error messages are already translated by the server (Accept-Language), so the UI shows them as they come.
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

// Where the refresh token is kept. The back office uses sessionStorage (closing the tab signs out); the customer, merchant and driver apps
// keep it in localStorage under their own key so an installed app stays signed in (see docs/gaps.md for the trade-off).
let REFRESH_KEY = 'msb.refresh';
let store: Storage = sessionStorage;
export function configureSession(o: { key: string; persistent: boolean }) { REFRESH_KEY = o.key; store = o.persistent ? localStorage : sessionStorage; }
let access: string | null = null;
let language = 'dz';
let onEnded: (() => void) | null = null;

export const session = {
  setLanguage(l: string) { language = l; },
  setTokens(t: { accessToken: string; refreshToken: string }) { access = t.accessToken; store.setItem(REFRESH_KEY, t.refreshToken); },
  hasRefresh() { return !!store.getItem(REFRESH_KEY); },
  refreshToken() { return store.getItem(REFRESH_KEY); },
  clear() { access = null; store.removeItem(REFRESH_KEY); },
  onEnded(fn: () => void) { onEnded = fn; },
};

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const rt = store.getItem(REFRESH_KEY);
  if (!rt) return false;
  refreshing ??= (async () => {
    try {
      const r = await fetch('/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': language }, body: JSON.stringify({ refreshToken: rt }) });
      if (!r.ok) return false;
      session.setTokens(await r.json());
      return true;
    } catch { return false; } finally { setTimeout(() => { refreshing = null; }, 0); }
  })();
  return refreshing;
}

export async function api<T = any>(method: string, path: string, body?: unknown, retried = false, extra: Record<string, string> = {}): Promise<T> {
  return (await call<T>(method, path, body, retried, extra)).data;
}

/** One page of a long list (pages start at 1). The server says whether another page follows (header X-Has-More). */
export async function apiPage<T = any>(path: string, page: number): Promise<{ data: T; hasMore: boolean }> {
  const r = await call<T>('GET', path, undefined, false, page > 1 ? { 'x-page': String(page) } : {});
  return { data: r.data, hasMore: r.headers?.get('x-has-more') === 'true' };
}

async function call<T>(method: string, path: string, body: unknown, retried: boolean, extra: Record<string, string>): Promise<{ data: T; headers: Headers | null }> {
  const headers: Record<string, string> = { 'accept-language': language, ...extra };
  const file = typeof Blob !== 'undefined' && body instanceof Blob; // uploads send the file itself
  if (body !== undefined) headers['content-type'] = file ? 'application/octet-stream' : 'application/json';
  if (access) headers.authorization = `Bearer ${access}`;
  let r: Response;
  try { r = await fetch(`/v1${path}`, { method, headers, body: body === undefined ? undefined : file ? (body as Blob) : JSON.stringify(body) }); }
  catch { throw new ApiError(0, 'network', ''); }
  if (r.status === 401 && !retried && !path.startsWith('/auth/') && (await refresh())) return call<T>(method, path, body, true, extra);
  if (r.status === 401 && !path.startsWith('/auth/')) { session.clear(); onEnded?.(); }
  if (r.status === 204) return { data: undefined as T, headers: r.headers ?? null };
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.code ?? `http_${r.status}`, data.message ?? '', data.details);
  return { data: data as T, headers: r.headers ?? null };
}

/** Downloads a protected file (with the access token) so the screen can show or save it. */
export async function apiBlob(path: string, retried = false): Promise<Blob> {
  const headers: Record<string, string> = { 'accept-language': language };
  if (access) headers.authorization = `Bearer ${access}`;
  let r: Response;
  try { r = await fetch(`/v1${path}`, { headers }); } catch { throw new ApiError(0, 'network', ''); }
  if (r.status === 401 && !retried && (await refresh())) return apiBlob(path, true);
  if (r.status === 401) { session.clear(); onEnded?.(); }
  if (!r.ok) { const data = await r.json().catch(() => ({})); throw new ApiError(r.status, data.code ?? `http_${r.status}`, data.message ?? '', data.details); }
  return r.blob();
}

/** Restores the session after a reload: trades the stored refresh token for a fresh access token. */
export async function resume(): Promise<boolean> { return session.hasRefresh() && refresh(); }
