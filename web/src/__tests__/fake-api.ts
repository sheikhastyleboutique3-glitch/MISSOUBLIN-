import { vi } from 'vitest';
/** A tiny stand-in for the API: routes are "METHOD /path" -> handler. Every call is recorded so tests can check what the UI sent. */
export type Handler = (body: any, headers: Record<string, string>) => { status?: number; body?: any };
export function fakeApi(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body: any; headers: Record<string, string> }[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase(); const path = String(url).replace(/^\/v1/, '');
    const headers = (init.headers ?? {}) as Record<string, string>; const body = init.body ? (typeof init.body === 'string' ? JSON.parse(init.body) : init.body) : undefined;
    calls.push({ method, path, body, headers });
    const h = routes[`${method} ${path}`] ?? routes[`${method} ${path.split('?')[0]}`];
    const r = h ? h(body, headers) : { status: 404, body: { code: 'not_found', message: 'not found' } };
    const status = r.status ?? 200;
    if ((r as any).raw !== undefined) return new Response((r as any).raw, { status, headers: { 'content-type': (r as any).type } }); // a file: plain text keeps it portable across Node versions
    return new Response(status === 204 ? null : JSON.stringify(r.body ?? {}), { status, headers: { 'content-type': 'application/json', ...((r as any).headers ?? {}) } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}
export const tokens = { accessToken: 'acc-1', refreshToken: 'ref-1', expiresIn: 900 };
export const profile = (permissions: string[], extra: object = {}) => ({ id: 'u1', email: 'boss@co.dz', phone: null, fullName: 'Samira B.', language: 'dz', type: 'staff', mfaEnabled: false, roles: [{ code: 'x', name: 'Role X' }], permissions, scopes: {}, ...extra });
