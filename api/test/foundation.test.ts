import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { AuthService, MAX_FAILED_ATTEMPTS } from '../src/modules/identity/auth.service';
import { migrate } from '../src/db/migrate';

let t: Awaited<ReturnType<typeof setup>>;
let ceoToken: string;
const login = (email: string, password = PW) => request(t.app.getHttpServer()).post('/v1/auth/login').send({ email, password });
const tokenOf = async (email: string) => (await login(email)).body.accessToken as string;
const api = (token: string) => ({
  get: (u: string) => request(t.app.getHttpServer()).get(u).set('Authorization', `Bearer ${token}`),
  post: (u: string, b: object) => request(t.app.getHttpServer()).post(u).set('Authorization', `Bearer ${token}`).send(b),
  patch: (u: string, b: object) => request(t.app.getHttpServer()).patch(u).set('Authorization', `Bearer ${token}`).send(b),
});

beforeAll(async () => { t = await setup(); ceoToken = await tokenOf('ceo@test.dz'); });
afterAll(async () => { await t.app.close(); });

describe('migrations', () => {
  it('are idempotent', async () => { expect(await migrate(t.db)).toEqual([]); });
});

describe('authentication', () => {
  it('rejects requests without a token', async () => {
    expect((await request(t.app.getHttpServer()).get('/v1/branches')).status).toBe(401);
  });
  it('allows the public health check', async () => {
    expect((await request(t.app.getHttpServer()).get('/v1/healthz')).status).toBe(200);
  });
  it('rejects a forged token', async () => {
    expect((await api('abc.def.ghi').get('/v1/me')).status).toBe(401);
  });
  it('gives the same error for unknown user and wrong password', async () => {
    const a = await login('nobody@test.dz'); const b = await login('ceo@test.dz', 'wrong-password-xx');
    expect(a.status).toBe(401); expect(b.status).toBe(401); expect(a.body).toEqual(b.body);
  });
  it('locks the account after repeated failures, even for the right password', async () => {
    await seedUser(t.db, t.boot, 'lock@test.dz');
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) await login('lock@test.dz', 'bad-password-xx');
    expect((await login('lock@test.dz')).status).toBe(401);
    const ev = (await t.db.query(`select event from auth_events where email='lock@test.dz'`)).rows.map((r: any) => r.event);
    expect(ev).toContain('account_locked');
  });
  it('rotates refresh tokens and revokes everything when an old one is replayed', async () => {
    const first = (await login('ceo@test.dz')).body;
    const rot = await request(t.app.getHttpServer()).post('/v1/auth/refresh').send({ refreshToken: first.refreshToken });
    expect(rot.status).toBe(200);
    const replay = await request(t.app.getHttpServer()).post('/v1/auth/refresh').send({ refreshToken: first.refreshToken });
    expect(replay.status).toBe(401);
    const afterReplay = await request(t.app.getHttpServer()).post('/v1/auth/refresh').send({ refreshToken: rot.body.refreshToken });
    expect(afterReplay.status).toBe(401);
    expect((await api(ceoToken).get('/v1/me')).status).toBe(401);   // every sign-in of that person ends, access tokens included
    ceoToken = await tokenOf('ceo@test.dz');
  });
  it('rejects JWT_SECRET that is too short', () => {
    expect(() => new AuthService(t.db, 'short', null as any)).toThrow();
  });
});

describe('authorization and branch scope', () => {
  let branchA: string, branchB: string, mgrToken: string;
  beforeAll(async () => {
    branchA = (await api(ceoToken).post('/v1/branches', { code: 'ALG', name: 'Alger' })).body.id;
    branchB = (await api(ceoToken).post('/v1/branches', { code: 'ORN', name: 'Oran' })).body.id;
    await seedUser(t.db, t.boot, 'mgra@test.dz', 'branch_manager', { type: 'branch', id: branchA });
    mgrToken = await tokenOf('mgra@test.dz');
  });
  it('branch manager sees only their branch', async () => {
    const r = await api(mgrToken).get('/v1/branches');
    expect(r.status).toBe(200);
    expect(r.body.map((b: any) => b.id)).toEqual([branchA]);
    const ceo = await api(ceoToken).get('/v1/branches');
    expect(ceo.body.length).toBe(3);
  });
  it('branch manager can create departments in own branch only', async () => {
    expect((await api(mgrToken).post('/v1/departments', { name: 'Ops', branchId: branchA })).status).toBe(201);
    expect((await api(mgrToken).post('/v1/departments', { name: 'Ops', branchId: branchB })).status).toBe(403);
    expect((await api(mgrToken).post('/v1/departments', { name: 'Global' })).status).toBe(403);
  });
  it('branch manager cannot create branches, users, or read audit', async () => {
    expect((await api(mgrToken).post('/v1/branches', { code: 'X', name: 'X' })).status).toBe(403);
    expect((await api(mgrToken).post('/v1/users', { email: 'n@test.dz', fullName: 'New', password: PW })).status).toBe(403);
    expect((await api(mgrToken).get('/v1/audit')).status).toBe(403);
  });
  it('validates input and rejects unknown fields', async () => {
    expect((await api(ceoToken).post('/v1/branches', { code: '', name: 'x' })).status).toBe(400);
    expect((await api(ceoToken).post('/v1/branches', { code: 'Z', name: 'z', isHq: true })).status).toBe(400);
  });
  it('suspension revokes access immediately and is audited with a reason', async () => {
    const id = await seedUser(t.db, t.boot, 'tmp@test.dz', 'hr');
    const tok = await tokenOf('tmp@test.dz');
    expect((await api(tok).get('/v1/branches')).status).toBe(200);
    expect((await api(ceoToken).patch(`/v1/users/${id}/status`, { status: 'suspended', reason: 'left company' })).status).toBe(200);
    expect((await api(tok).get('/v1/branches')).status).toBe(401);
    expect((await login('tmp@test.dz')).status).toBe(401);
    const a = (await api(ceoToken).get(`/v1/audit?entityType=user&entityId=${id}`)).body;
    expect(a.some((e: any) => e.action === 'user.suspended' && e.reason === 'left company')).toBe(true);
  });
  it('users keep their own language preference', async () => {
    expect((await api(mgrToken).patch('/v1/me/language', { language: 'fr' })).status).toBe(200);
    expect((await api(ceoToken).get('/v1/me')).body.language).toBe('dz');
    expect((await api(mgrToken).get('/v1/me')).body.language).toBe('fr');
    expect((await api(mgrToken).patch('/v1/me/language', { language: 'xx' })).status).toBe(400);
  });
});

describe('audit log immutability', () => {
  it('cannot be updated or deleted, even with direct SQL', async () => {
    await expect(t.db.query(`update audit_events set action='x'`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`delete from audit_events`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`delete from auth_events`)).rejects.toThrow(/append-only/);
  });
  it('records branch creation with the actor', async () => {
    const a = (await api(ceoToken).get('/v1/audit?entityType=branch')).body;
    expect(a.length).toBeGreaterThan(0); expect(a[0].actor_id).toBeTruthy();
  });
});

describe('approvals: role assignment', () => {
  let hrToken: string, hrId: string, targetId: string, ceo2Token: string, hasRole: (uid: string) => Promise<boolean>;
  beforeAll(async () => {
    hrId = await seedUser(t.db, t.boot, 'hr1@test.dz', 'hr'); hrToken = await tokenOf('hr1@test.dz');
    targetId = await seedUser(t.db, t.boot, 'target@test.dz');
    await seedUser(t.db, t.boot, 'ceo2@test.dz', 'ceo'); ceo2Token = await tokenOf('ceo2@test.dz');
    hasRole = async uid => ((await t.db.query('select 1 from user_roles where user_id=$1', [uid])).rowCount ?? 0) > 0;
  });
  it('does not apply a role until approved by someone else', async () => {
    const r = await api(hrToken).post('/v1/role-requests', { userId: targetId, roleCode: 'internal_auditor', scopeType: 'company', reason: 'new auditor' });
    expect(r.status).toBe(201);
    expect(await hasRole(targetId)).toBe(false);
    // HR lacks approval permission
    expect((await api(hrToken).post(`/v1/approvals/${r.body.id}/decision`, { decision: 'approved' })).status).toBe(403);
    expect(await hasRole(targetId)).toBe(false);
    const ok = await api(ceoToken).post(`/v1/approvals/${r.body.id}/decision`, { decision: 'approved', comment: 'ok' });
    expect(ok.status).toBe(200); expect(ok.body.status).toBe('approved');
    expect(await hasRole(targetId)).toBe(true);
    const a = (await api(ceoToken).get(`/v1/audit?entityType=user&entityId=${targetId}`)).body;
    const ev = a.find((e: any) => e.action === 'role.assigned');
    expect(ev.approval_id).toBe(r.body.id);
  });
  it('blocks self-approval even for a user who holds the approval permission', async () => {
    const r = await api(ceoToken).post('/v1/role-requests', { userId: hrId, roleCode: 'it_admin', scopeType: 'company', reason: 'extra duty' });
    expect(r.status).toBe(201);
    const self = await api(ceoToken).post(`/v1/approvals/${r.body.id}/decision`, { decision: 'approved' });
    expect(self.status).toBe(403); expect(self.body.code).toBe('separation_of_duties');
    expect((await api(ceo2Token).post(`/v1/approvals/${r.body.id}/decision`, { decision: 'approved' })).status).toBe(200);
  });
  it('database also refuses self-approval (defence in depth)', async () => {
    const r = await api(hrToken).post('/v1/role-requests', { userId: targetId, roleCode: 'hr', scopeType: 'company', reason: 'db check' });
    await expect(t.db.query(`update approval_steps set decided_by=$2, decision='approved' where request_id=$1`, [r.body.id, hrId])).rejects.toThrow(/separation of duties/);
  });
  it('rejection leaves nothing applied and cannot be decided twice', async () => {
    const r = await api(hrToken).post('/v1/role-requests', { userId: targetId, roleCode: 'it_admin', scopeType: 'company', reason: 'try' });
    const rej = await api(ceoToken).post(`/v1/approvals/${r.body.id}/decision`, { decision: 'rejected', comment: 'no' });
    expect(rej.body.status).toBe('rejected');
    expect((await api(ceoToken).post(`/v1/approvals/${r.body.id}/decision`, { decision: 'approved' })).status).toBe(400);
    const roles = (await t.db.query(`select r.code from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=$1`, [targetId])).rows.map((x: any) => x.code);
    expect(roles).toEqual(['internal_auditor']);
  });
  it('a branch manager can only request roles inside their own branch', async () => {
    const b1 = (await t.db.query(`select id from branches where code='ALG'`)).rows[0].id;
    const b2 = (await t.db.query(`select id from branches where code='ORN'`)).rows[0].id;
    const mgr = await tokenOf('mgra@test.dz');
    const own = await api(mgr).post('/v1/role-requests', { userId: targetId, roleCode: 'hr', scopeType: 'branch', scopeId: b1, reason: 'local hr' });
    expect(own.status).toBe(201);
    const other = await api(mgr).post('/v1/role-requests', { userId: targetId, roleCode: 'hr', scopeType: 'branch', scopeId: b2, reason: 'sneaky' });
    expect(other.status).toBe(403);
    const company = await api(mgr).post('/v1/role-requests', { userId: targetId, roleCode: 'ceo', scopeType: 'company', reason: 'escalate' });
    expect(company.status).toBe(403);
  });
  it('a failing handler is recorded as failed, never as approved', async () => {
    const uid = await seedUser(t.db, t.boot, 'gone@test.dz');
    const r = await api(hrToken).post('/v1/role-requests', { userId: uid, roleCode: 'hr', scopeType: 'company', reason: 'will fail' });
    await t.db.query(`update users set status='suspended' where id=$1`, [uid]);
    const d = await api(ceoToken).post(`/v1/approvals/${r.body.id}/decision`, { decision: 'approved' });
    expect(d.status).toBe(409);
    const row = (await t.db.query('select status, failure from approval_requests where id=$1', [r.body.id])).rows[0];
    expect(row.status).toBe('failed'); expect(row.failure).toMatch(/no longer valid/);
    expect((await t.db.query('select 1 from user_roles where user_id=$1', [uid])).rowCount).toBe(0);
  });
});
