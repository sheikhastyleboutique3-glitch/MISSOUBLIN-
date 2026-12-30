import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ModulesContainer } from '@nestjs/core';
import { setup, seedUser, PW, PGliteDb } from './helpers';
import { assertStrongSecret } from '../src/common/secrets';
import { migrate } from '../src/db/migrate';
import { hotp, totpStep } from '../src/common/totp';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const loginRes = (identifier: string, password: string) => http().post('/v1/auth/login').send({ identifier, password });
const UUID = '00000000-0000-4000-8000-000000000001';
const METHODS: Record<number, string> = { 0: 'get', 1: 'post', 2: 'put', 3: 'delete', 4: 'patch' };

beforeAll(async () => { t = await setup(); });
afterAll(async () => { await t.app.close(); });

describe('start-up secrets', () => {
  it('refuses short keys, example placeholders and low-variety keys; accepts a random 64-hex key', () => {
    expect(() => assertStrongSecret('K', undefined)).toThrow(/required/); expect(() => assertStrongSecret('K', 'short')).toThrow(/required/);
    for (const bad of ['generate-a-random-string-of-at-least-32-characters', 'another-random-string-of-at-least-32-characters', 'change-me-change-me-change-me-change-me', 'REPLACE_WITH_openssl_rand_hex_32_please!!', 'a'.repeat(40), 'abababababababababababababababab12'])
      expect(() => assertStrongSecret('K', bad), bad).toThrow(/placeholder|predictable/);
    expect(assertStrongSecret('K', '9f2c1b7e4a6d8035c1e97b2a40f6d3815be7a09c2d4f6e8a1b3c5d7e9f024681')).toHaveLength(64);
  });
});

describe('every route is protected', () => {
  it('answers 401 without a token on every route except an explicit, reviewed list of public ones', async () => {
    const routes: { method: string; path: string; isPublic: boolean }[] = [];
    for (const mod of t.app.get(ModulesContainer).values()) for (const w of mod.controllers.values()) {
      const cls: any = w.metatype; if (!cls || !Reflect.getMetadata('path', cls) === undefined) continue;
      const base = String(Reflect.getMetadata('path', cls) ?? '');
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        const h = cls.prototype[name]; const m = Reflect.getMetadata('method', h); if (m === undefined) continue;
        const sub = String(Reflect.getMetadata('path', h) ?? '');
        routes.push({ method: METHODS[m], path: ('/' + base + '/' + sub).replace(/\/+/g, '/').replace(/\/$/, '').replace(/:[A-Za-z]+/g, UUID), isPublic: !!Reflect.getMetadata('public', h) || !!Reflect.getMetadata('public', cls) });
      }
    }
    expect(routes.length).toBeGreaterThan(300);
    const open: string[] = [];
    for (const r of routes) {
      const res = await (http() as any)[r.method](r.path).send({});
      if (r.isPublic) { open.push(`${r.method.toUpperCase()} ${r.path}`); continue; }
      expect(res.status, `${r.method.toUpperCase()} ${r.path}`).toBe(401);
    }
    // Adding a public route must be a conscious decision: update this list in the same change, after a security review.
    expect(open.sort()).toEqual([
      'GET /v1/healthz', 'GET /v1/readyz',
      'GET /v1/metrics', // monitoring: answers 404 unless the separate METRICS_TOKEN is sent
      'GET /v1/track/' + UUID,
      'POST /v1/auth/login', 'POST /v1/auth/logout', 'POST /v1/auth/mfa', 'POST /v1/auth/refresh',
      'POST /v1/auth/password/forgot', 'POST /v1/auth/password/reset', 'POST /v1/auth/password/reset-link', // password reset: rate-limited, same answer for unknown numbers
      'GET /v1/public/images/' + UUID, // product pictures only; every other file needs a sign-in and a permission
      'POST /v1/driver/register', 'POST /v1/merchant/register', 'POST /v1/shop/phone/resend', 'POST /v1/shop/phone/verify', 'POST /v1/shop/register',
    ].sort());
  });
  it('health says alive, readiness says the database answers', async () => {
    expect((await http().get('/v1/healthz')).body).toEqual({ status: 'ok' }); expect((await http().get('/v1/readyz')).body).toEqual({ status: 'ready' });
  });
});

describe('sessions and passwords', () => {
  let tokens: { accessToken: string; refreshToken: string };
  beforeAll(async () => { await seedUser(t.db, t.boot, 'pw@test.dz', 'hr'); });
  it('a parallel double use of one refresh token lets exactly one through and then revokes the whole family', async () => {
    tokens = (await loginRes('pw@test.dz', PW)).body;
    const go = () => http().post('/v1/auth/refresh').send({ refreshToken: tokens.refreshToken });
    const [a, b] = await Promise.all([go(), go()]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
    const winner = (a.status === 200 ? a : b).body.refreshToken;
    expect((await http().post('/v1/auth/refresh').send({ refreshToken: winner })).status).toBe(401);   // reuse was detected: nobody keeps a session
  });
  it('changing the password needs the current one, a strong new one, ends every session, and the old password stops working', async () => {
    tokens = (await loginRes('pw@test.dz', PW)).body; const me = as(tokens.accessToken);
    expect((await me.post('/v1/me/password', { currentPassword: 'not-the-password', newPassword: 'brand-new-password-1' })).status).toBe(401);
    expect((await me.post('/v1/me/password', { currentPassword: PW, newPassword: 'short' })).status).toBe(400);
    expect((await me.post('/v1/me/password', { currentPassword: PW, newPassword: PW })).body.code).toBe('password_unchanged');
    expect((await me.post('/v1/me/password', { currentPassword: PW, newPassword: 'brand-new-password-1' })).status).toBe(200);
    expect((await http().post('/v1/auth/refresh').send({ refreshToken: tokens.refreshToken })).status).toBe(401);
    expect((await loginRes('pw@test.dz', PW)).status).toBe(401); expect((await loginRes('pw@test.dz', 'brand-new-password-1')).status).toBe(200);
  });
  it('five wrong passwords in a burst lock the account, and the right one is then refused', async () => {
    await seedUser(t.db, t.boot, 'lock@test.dz', 'hr');
    await Promise.all(Array.from({ length: 8 }, () => loginRes('lock@test.dz', 'wrong-password-x')));
    expect((await t.db.query(`select locked_until is not null as locked from users where email='lock@test.dz'`)).rows[0].locked).toBe(true);
    expect((await loginRes('lock@test.dz', PW)).status).toBe(401);
  });
});

describe('two-step verification can be required', () => {
  it('cannot be switched on by someone without it; once on, a staff account without it can only set it up; the settings screen stays reachable', async () => {
    await seedUser(t.db, t.boot, 'adm@test.dz', 'ceo'); await seedUser(t.db, t.boot, 'adm2@test.dz', 'ceo');
    const adm = (await loginRes('adm@test.dz', PW)).body.accessToken, adm2 = (await loginRes('adm2@test.dz', PW)).body.accessToken;
    const setting = (tok: string, value: boolean) => request(t.app.getHttpServer()).patch('/v1/settings/security.mfa_required_for_admins').set('Authorization', `Bearer ${tok}`).send({ value, reason: 'test policy' });
    expect((await setting(adm, true)).body.code).toBe('mfa_required_first');                      // would lock the person who turns it on
    const s1 = await as(adm).post('/v1/me/mfa/setup'); expect((await as(adm).post('/v1/me/mfa/enable', { code: hotp(s1.body.secret, totpStep()) })).status).toBe(200);
    expect((await setting(adm, true)).status).toBe(200);
    const blocked = await as(adm2).get('/v1/admin/risks'); expect(blocked.status).toBe(403); expect(blocked.body.code).toBe('mfa_enrollment_required');
    expect((await as(adm2).get('/v1/settings')).status).not.toBe(403);                              // not blocked by the policy
    expect((await as(adm2).get('/v1/me/profile')).body.mfaEnabled).toBe(false);                     // the interface can still learn it must ask for setup
    expect((await as(adm2).get('/v1/me/hr/profile')).body.code).toBe('mfa_enrollment_required');        // other /v1/me routes stay blocked
    const s2 = await as(adm2).post('/v1/me/mfa/setup'); expect(s2.status).toBe(201);
    expect((await as(adm2).post('/v1/me/mfa/enable', { code: hotp(s2.body.secret, totpStep()) })).status).toBe(200);
    expect((await as(adm2).get('/v1/admin/risks')).status).toBe(200);
    expect((await setting(adm, false)).status).toBe(200);
  });
});

describe('append-only data and migrations', () => {
  it('append-only tables cannot be truncated, and cash movements and refund payouts are now immutable', async () => {
    await expect(t.db.query('truncate job_runs')).rejects.toThrow(/append-only/); await expect(t.db.query('truncate loyalty_ledger')).rejects.toThrow(/append-only/); await expect(t.db.query('truncate risk_reviews')).rejects.toThrow(/append-only/);
    const n = Number((await t.db.query(`select count(*)::int as n from pg_trigger where tgname like '%\\_no\\_truncate'`)).rows[0].n); expect(n).toBeGreaterThanOrEqual(15);
    for (const tb of ['cash_movements', 'refund_payouts']) expect(Number((await t.db.query(`select count(*)::int as n from pg_trigger where tgrelid = '${tb}'::regclass and tgname like '%immutable'`)).rows[0].n)).toBe(1);
  });
  it('two instances migrating at once do not clash; a failing migration rolls back completely and stops', async () => {
    const db = new PGliteDb(new PGlite({ parsers: { 1082: (v: string) => v } }));
    const [a, b] = await Promise.all([migrate(db), migrate(db)]);
    expect([...a, ...b].length).toBe(new Set([...a, ...b]).size);                                    // every file applied exactly once
    const dir = mkdtempSync(join(tmpdir(), 'mig-')); writeFileSync(join(dir, '001_ok.sql'), 'create table mig_ok(id int);'); writeFileSync(join(dir, '002_bad.sql'), 'create table mig_half(id int); select 1/0;');
    const db2 = new PGliteDb(new PGlite());
    await expect(migrate(db2, dir)).rejects.toThrow(/002_bad.sql failed/);
    expect((await db2.query(`select to_regclass('mig_half') as r`)).rows[0].r).toBe(null);          // nothing of the failed file remains
    expect((await db2.query('select name from schema_migrations')).rows.map((r: any) => r.name)).toEqual(['001_ok.sql']);
  });
});

describe('bad input answers 4xx, not 500', () => {
  it('handles NaN paging, prototype setting keys, bad years and bad ids', async () => {
    const ceo = (await loginRes('ceo@test.dz', PW)).body.accessToken;
    expect((await request(t.app.getHttpServer()).patch('/v1/settings/constructor').set('Authorization', `Bearer ${ceo}`).send({ value: 1, reason: 'prototype key' })).status).toBe(400);
    expect((await as(ceo).get('/v1/admin/hr/holidays?year=abc')).status).toBe(400);
    expect((await as(ceo).get('/v1/audit?entityId=not-a-uuid')).status).toBe(400);
    const phone = '0557000009'; await http().post('/v1/shop/register').send({ phone, fullName: 'Paging', password: 'secret-pass' });
    await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.last('+213557000009')!.text.match(/\d{6}/)![0] });
    const ct = (await loginRes(phone, 'secret-pass')).body.accessToken;
    expect((await as(ct).get('/v1/shop/merchants?limit=abc&offset=xyz')).status).toBe(200);
    expect((await as(ct).get('/v1/shop/merchants?limit=999999999999999999999')).status).toBe(200);
  });
});

describe('foreign keys are indexed', () => {
  it('every single-column foreign key has an index, except "who did it" and tenant columns (users, companies, approvals, permissions)', async () => {
    const r = await t.db.query(`
      select c.conrelid::regclass::text as tbl, a.attname as col from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum = c.conkey[1]
       where c.contype='f' and array_length(c.conkey,1)=1 and not exists (select 1 from pg_index i where i.indrelid=c.conrelid and i.indkey[0] = c.conkey[1])
         and c.confrelid::regclass::text not in ('users','companies','approval_requests','permissions') order by 1,2`);
    expect(r.rows.map((x: any) => `${x.tbl}.${x.col}`), 'add an index in your migration for these foreign keys').toEqual([]);
  });
});

describe('my profile', () => {
  it('returns who I am, my roles and every permission I hold with its scope, and nothing about anyone else', async () => {
    const uid = await seedUser(t.db, t.boot, 'prof@test.dz', 'hr');
    const br = (await t.db.query(`insert into branches(company_id,code,name) values ($1,'ORN','Oran') returning id`, [t.boot.companyId])).rows[0].id;
    await t.db.query('insert into user_roles(user_id, role_id, scope_type, scope_id) values ($1,$2,$3,$4)', [uid, t.boot.roleIds.branch_manager, 'branch', br]);
    const tok = (await loginRes('prof@test.dz', PW)).body.accessToken;
    const p = (await as(tok).get('/v1/me/profile')).body;
    expect(p).toMatchObject({ id: uid, email: 'prof@test.dz', type: 'staff', mfaEnabled: false });
    expect(p.roles.map((r: any) => r.code).sort()).toEqual(['branch_manager', 'hr']);
    expect(p.permissions).toContain('identity.users.create'); expect(p.permissions).toContain('approvals.approve.l1');
    expect(p.scopes['identity.users.create']).toEqual({ company: true, branches: [], departments: [] });
    expect(p.scopes['approvals.approve.l1']).toEqual({ company: false, branches: [br], departments: [] });
    expect(p.permissions).not.toContain('accounting.post');
    expect(JSON.stringify(p)).not.toMatch(/password|hash/i);
    expect((await http().get('/v1/me/profile')).status).toBe(401);
  });
});

describe('users and roles lists', () => {
  it('lists accounts with their roles, can narrow to staff, and lists roles with what they allow', async () => {
    const ceo = (await loginRes('ceo@test.dz', PW)).body.accessToken;
    const phone = '0557000011'; await http().post('/v1/shop/register').send({ phone, fullName: 'Shopper', password: 'secret-pass' });
    const all = (await as(ceo).get('/v1/users')).body; const staff = (await as(ceo).get('/v1/users?type=staff')).body;
    expect(all.some((x: any) => x.user_type === 'customer')).toBe(true); expect(staff.every((x: any) => x.user_type === 'staff')).toBe(true);
    expect(staff.find((x: any) => x.email === 'ceo@test.dz').roles).toEqual([{ code: 'ceo', name: 'CEO', scopeType: 'company', scopeId: null }]);
    expect(JSON.stringify(all)).not.toMatch(/password_hash/);
    expect((await as(ceo).get('/v1/users?type=robot')).status).toBe(400);
    const roles = (await as(ceo).get('/v1/roles')).body; const ap = roles.find((r: any) => r.code === 'ap_clerk');
    expect(ap.permissions).toEqual(['procurement.invoice.record', 'procurement.read']);
    await seedUser(t.db, t.boot, 'norole@test.dz'); const nr = (await loginRes('norole@test.dz', PW)).body.accessToken;
    expect((await as(nr).get('/v1/roles')).status).toBe(403); expect((await as(nr).get('/v1/users')).status).toBe(403);
  });
});

describe('API security headers (gap 24)', () => {
  it('every answer, signed in or not, error or success, carries the safe defaults and no framework banner', async () => {
    const t = await setup();
    try {
      const tok = (await request(t.app.getHttpServer()).post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken;
      for (const r of [await request(t.app.getHttpServer()).get('/v1/readyz'), await request(t.app.getHttpServer()).get('/v1/admin/risks'),
                       await request(t.app.getHttpServer()).get('/v1/me').set('Authorization', `Bearer ${tok}`), await request(t.app.getHttpServer()).get('/v1/nope')]) {
        expect(r.headers['x-content-type-options']).toBe('nosniff'); expect(r.headers['x-frame-options']).toBe('DENY');
        expect(r.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
        expect(r.headers['cache-control']).toBe('no-store'); expect(r.headers['referrer-policy']).toBe('no-referrer');
        expect(r.headers['x-powered-by']).toBeUndefined();
      }
    } finally { await t.app.close(); }
  });
});
