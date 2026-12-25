/**
 * The only door to the API. The browser always calls the SAME origin (/v1/...), so no secrets or tokens travel across sites.
 * - The access token lives in memory only. The refresh token is kept in sessionStorage so a page reload in the same tab stays signed in;
 *   closing the tab ends it. (An httpOnly cookie would be stronger; see docs/gaps.md.)
 * - Error messages are already translated by the server (Accept-Language), so the UI shows them as they come.
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

const REFRESH_KEY = 'msb.refresh';
let access: string | null = null;
let language = 'dz';
let onEnded: (() => void) | null = null;

export const session = {
  setLanguage(l: string) { language = l; },
  setTokens(t: { accessToken: string; refreshToken: string }) { access = t.accessToken; sessionStorage.setItem(REFRESH_KEY, t.refreshToken); },
  hasRefresh() { return !!sessionStorage.getItem(REFRESH_KEY); },
  clear() { access = null; sessionStorage.removeItem(REFRESH_KEY); },
  onEnded(fn: () => void) { onEnded = fn; },
};

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const rt = sessionStorage.getItem(REFRESH_KEY);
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

export async function api<T = any>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = { 'accept-language': language };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (access) headers.authorization = `Bearer ${access}`;
  let r: Response;
  try { r = await fetch(`/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new ApiError(0, 'network', ''); }
  if (r.status === 401 && !retried && !path.startsWith('/auth/') && (await refresh())) return api<T>(method, path, body, true);
  if (r.status === 401 && !path.startsWith('/auth/')) { session.clear(); onEnded?.(); }
  if (r.status === 204) return undefined as T;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.code ?? `http_${r.status}`, data.message ?? '', data.details);
  return data as T;
}

/** Restores the session after a reload: trades the stored refresh token for a fresh access token. */
export async function resume(): Promise<boolean> { return session.hasRefresh() && refresh(); }
