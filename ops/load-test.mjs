#!/usr/bin/env node
// A simple load test with no packages: N virtual users signed in as the owner repeat a mix of everyday reads for D seconds.
// It measures, it does not tune: run it against a copy of production or a staging server, never against real users.
//
//   API_URL=https://staging.example.dz OWNER_EMAIL=... OWNER_PASSWORD=... USERS=20 SECONDS=60 node ops/load-test.mjs
//   optional limits that make it fail (exit 1):  MAX_P95_MS=800 MAX_ERROR_PCT=1
//
// The sign-in limit (10 a minute per address) applies: all users share one sign-in token.
const env = process.env;
const API = (env.API_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const USERS = Math.min(Math.max(Number(env.USERS ?? 10) || 10, 1), 500), SECONDS = Math.min(Math.max(Number(env.SECONDS ?? 30) || 30, 1), 3600);
const PATHS = (env.PATHS ?? '/v1/me,/v1/admin/bi/dashboard,/v1/admin/insights,/v1/admin/orders,/v1/notifications,/v1/approvals/pending').split(',').map(s => s.trim()).filter(Boolean);

export function percentile(sorted, p) { if (!sorted.length) return null; const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1); return sorted[Math.max(0, i)]; }
export function summarise(samples, seconds) {
  const by = new Map();
  for (const s of samples) { if (!by.has(s.path)) by.set(s.path, []); by.get(s.path).push(s); }
  const one = list => { const ms = list.map(s => s.ms).sort((a, b) => a - b); const errors = list.filter(s => !s.ok).length;
    return { requests: list.length, errors, errorPct: list.length ? Math.round((errors / list.length) * 1000) / 10 : 0, p50: percentile(ms, 50), p95: percentile(ms, 95), max: ms.at(-1) ?? null }; };
  return { total: { ...one(samples), perSecond: Math.round((samples.length / seconds) * 10) / 10 }, paths: Object.fromEntries([...by].map(([p, l]) => [p, one(l)])) };
}

async function main() {
  if (!env.OWNER_EMAIL || !env.OWNER_PASSWORD) throw new Error('OWNER_EMAIL and OWNER_PASSWORD are required');
  const login = await fetch(`${API}/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: env.OWNER_EMAIL, password: env.OWNER_PASSWORD }) });
  const tok = (await login.json()).accessToken; if (!tok) throw new Error(`sign-in failed (HTTP ${login.status}); an account with two-step sign-in cannot be used here`);
  const until = Date.now() + SECONDS * 1000; const samples = [];
  const user = async n => { let i = n;
    while (Date.now() < until) { const path = PATHS[i++ % PATHS.length]; const t0 = performance.now(); let ok = false;
      try { const r = await fetch(API + path, { headers: { authorization: `Bearer ${tok}` } }); await r.arrayBuffer(); ok = r.status < 500 && r.status !== 429; } catch { ok = false; }
      samples.push({ path, ms: Math.round(performance.now() - t0), ok }); } };
  await Promise.all(Array.from({ length: USERS }, (_, n) => user(n)));
  const s = summarise(samples, SECONDS);
  process.stdout.write(`${USERS} users, ${SECONDS}s, ${s.total.requests} requests (${s.total.perSecond}/s), errors ${s.total.errorPct}%, p50 ${s.total.p50} ms, p95 ${s.total.p95} ms, max ${s.total.max} ms\n`);
  for (const [p, v] of Object.entries(s.paths)) process.stdout.write(`  ${p}: ${v.requests} req, p95 ${v.p95} ms, errors ${v.errorPct}%\n`);
  const maxP95 = env.MAX_P95_MS ? Number(env.MAX_P95_MS) : null, maxErr = env.MAX_ERROR_PCT ? Number(env.MAX_ERROR_PCT) : null;
  if ((maxP95 !== null && s.total.p95 > maxP95) || (maxErr !== null && s.total.errorPct > maxErr)) { process.stdout.write('FAILED the limits\n'); process.exit(1); }
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
