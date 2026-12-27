import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

// A branch-scoped approver decides only requests of their branch; requests without a branch need company-wide scope.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
let ceo: string, A: string, B: string; const tok: Record<string, string> = {};
const decide = (who: string, id: string) => as(tok[who]).post(`/v1/approvals/${id}/decision`, { decision: 'approved', comment: 'ok' });

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  A = (await as(ceo).post('/v1/branches', { code: 'ALG', name: 'Alger' })).body.id; B = (await as(ceo).post('/v1/branches', { code: 'ORN', name: 'Oran' })).body.id;
  await seedUser(t.db, t.boot, 'hr@s.dz', 'hr');
  await seedUser(t.db, t.boot, 'appra@s.dz', 'hr_approver', { type: 'branch', id: A });
  await seedUser(t.db, t.boot, 'apprb@s.dz', 'hr_approver', { type: 'branch', id: B });
  await seedUser(t.db, t.boot, 'apprall@s.dz', 'hr_approver');
  for (const n of ['hr', 'apprA', 'apprB', 'apprAll']) tok[n] = await login(`${n.toLowerCase()}@s.dz`);
});
afterAll(async () => { await t.app.close(); });

async function termination(branchId?: string) {
  const e = await as(ceo).post('/v1/admin/hr/employees', { fullName: 'Worker', hireDate: '2024-01-01', ...(branchId ? { branchId } : {}) });
  expect(e.status).toBe(201);
  const r = await as(ceo).post(`/v1/admin/hr/employees/${e.body.id}/termination`, { endDate: '2030-01-31', reason: 'end of contract' });
  expect(r.status).toBe(201); return r.body.id as string;
}

describe('approver scope', () => {
  it('a request about an Alger employee is refused to the Oran approver and accepted from the Alger approver', async () => {
    const id = await termination(A);
    const no = await decide('apprB', id); expect(no.status).toBe(403);
    const ok = await decide('apprA', id); expect(ok.status).toBe(200); expect(ok.body.status).toBe('approved');
  });
  it('a request without a branch needs a company-wide approver', async () => {
    const id = await termination();
    expect((await decide('apprA', id)).status).toBe(403);
    expect((await decide('apprAll', id)).body.status).toBe('approved');
  });
  it('a company-wide approver can decide any branch', async () => {
    expect((await decide('apprAll', await termination(B))).body.status).toBe('approved');
  });
  it('transfers and contracts carry the employee\'s branch too', async () => {
    const e = (await as(ceo).post('/v1/admin/hr/employees', { fullName: 'Mover', hireDate: '2024-01-01', branchId: A })).body.id;
    const tr = await as(ceo).post(`/v1/admin/hr/employees/${e}/transfer`, { branchId: B, reason: 'needed in Oran' });
    expect(tr.status).toBe(201);
    expect((await decide('apprB', tr.body.id)).status).toBe(403);                // decided where the employee is now
    expect((await decide('apprA', tr.body.id)).body.status).toBe('approved');
    const e2 = (await as(ceo).post('/v1/admin/hr/employees', { fullName: 'Hire', hireDate: '2024-01-01', branchId: A })).body.id;
    const c = await as(ceo).post(`/v1/admin/hr/employees/${e2}/contracts`, { type: 'permanent', startDate: '2024-02-01', baseSalary: 1 });
    const sub = await as(ceo).post(`/v1/admin/hr/contracts/${c.body.id}/submit`);
    const row = (await t.db.query('select branch_id from approval_requests where id=$1', [sub.body.approvalId])).rows[0];
    expect(row.branch_id).toBe(A);
  });
});
