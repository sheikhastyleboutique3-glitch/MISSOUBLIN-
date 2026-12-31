import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

// Clause wording below is a test fixture, not legal advice.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const K = '/v1/admin/contract-clauses', C = '/v1/admin/contracts';
const U: Record<string, { id: string; tok: string }> = {};
const TEXT = 'TEST FIXTURE: payment is due thirty days after the invoice date.';

beforeAll(async () => {
  t = await setup();
  const mk = async (n: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, `${n}@test.dz`); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); U[n] = { id, tok: await login(`${n}@test.dz`) }; };
  await mk('cm', ['contract_manager']); await mk('cm2', ['contract_manager']); await mk('ca', ['contract_approver']); await mk('both', ['contract_manager', 'contract_approver']); await mk('none', []);
});
afterAll(async () => { await t.app.close(); });
const contract = async (o: object = {}) => (await as(U.cm.tok).post(C, { title: 'Supply of boxes', kind: 'supplier', counterparty: 'Cartons SARL', startDate: '2027-01-01', summary: 'Boxes for deliveries', ...o })).body.id as string;

describe('clause library', () => {
  let cl: string;
  it('a manager writes a clause; it is a draft that cannot go into a contract yet', async () => {
    expect((await as(U.none.tok).post(K, { code: 'payment_30', title: 'Payment 30 days', category: 'payment', language: 'fr', body: TEXT })).status).toBe(403);
    const r = await as(U.both.tok).post(K, { code: 'payment_30', title: 'Payment 30 days', category: 'payment', language: 'fr', body: TEXT }); expect(r.body).toMatchObject({ version: 1, status: 'draft' }); cl = r.body.id;
    expect((await as(U.cm.tok).post(K, { code: 'payment_30', title: 'Dup', category: 'payment', language: 'fr', body: TEXT })).body.code).toBe('clause_exists');
    expect((await as(U.cm.tok).post(K, { code: 'payment_30', title: 'Same code, Arabic', category: 'payment', language: 'ar', body: TEXT })).status).toBe(201);
    const k = await contract();
    expect((await as(U.cm.tok).post(`${C}/${k}/clauses`, { clauseId: cl })).body.code).toBe('clause_not_approved');
  });
  it('the author cannot approve the wording; another approver can; approved wording is frozen', async () => {
    expect((await as(U.cm.tok).post(`${K}/${cl}/approve`)).status).toBe(403);
    expect((await as(U.both.tok).post(`${K}/${cl}/approve`)).body.code).toBe('separation_of_duties');
    expect((await as(U.ca.tok).post(`${K}/${cl}/approve`)).body).toMatchObject({ version: 1, status: 'approved' });
    await expect(t.db.query(`update contract_clause_versions set body='changed afterwards by hand' where clause_id=$1`, [cl])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`delete from contract_clause_versions where clause_id=$1`, [cl])).rejects.toThrow(/frozen/);
  });
  it('a contract keeps its own copy: a new approved version changes the library, not the contract', async () => {
    const k = await contract();
    expect((await as(U.cm.tok).post(`${C}/${k}/clauses`, { clauseId: cl })).body).toMatchObject({ version: 1, position: 1 });
    expect((await as(U.cm.tok).post(`${C}/${k}/clauses`, { clauseId: cl })).body.code).toBe('already_linked');
    expect((await as(U.cm2.tok).post(`${K}/${cl}/draft`, { body: TEXT.replace('thirty', 'sixty') })).body).toMatchObject({ version: 2, status: 'draft' });
    expect((await as(U.ca.tok).post(`${K}/${cl}/approve`)).body.version).toBe(2);
    expect((await as(U.cm.tok).get(`${C}/${k}/clauses`)).body).toEqual([expect.objectContaining({ code: 'payment_30', version_no: 1, body: TEXT })]);
    const lib = (await as(U.cm.tok).get(`${K}?approved=true&language=fr`)).body; expect(lib).toEqual([expect.objectContaining({ code: 'payment_30', approved_version: 2, approved_body: TEXT.replace('thirty', 'sixty') })]);
    expect((await as(U.cm.tok).get(`${K}/${cl}`)).body.versions.map((v: any) => [v.version_no, v.status])).toEqual([[1, 'superseded'], [2, 'approved']]);
  });
  it('clauses change only while the contract is a draft; a retired clause is not offered', async () => {
    const k = await contract();
    await as(U.cm.tok).post(`${C}/${k}/clauses`, { clauseId: cl });
    expect((await as(U.cm.tok).post(`${C}/${k}/clauses/${cl}/remove`)).body.removed).toBe(true);
    await as(U.cm.tok).post(`${C}/${k}/clauses`, { clauseId: cl });
    await as(U.cm.tok).post(`${C}/${k}/submit`);
    expect((await as(U.cm.tok).post(`${C}/${k}/clauses/${cl}/remove`)).body.code).toBe('contract_not_draft');
    await as(U.cm.tok).post(`${K}/${cl}/active`, { active: false });
    expect((await as(U.cm.tok).post(`${C}/${await contract()}/clauses`, { clauseId: cl })).body.code).toBe('clause_inactive');
    expect((await as(U.cm.tok).get(`${K}?approved=true`)).body.map((x: any) => x.id)).not.toContain(cl);
  });
  it('the clauses of a confidential contract are as hidden as the contract', async () => {
    await as(U.cm.tok).post(`${K}/${cl}/active`, { active: true });
    const k = await contract({ confidential: true, title: 'Secret lease' });
    await as(U.cm.tok).post(`${C}/${k}/clauses`, { clauseId: cl });
    expect((await as(U.cm2.tok).get(`${C}/${k}/clauses`)).body.code).toBe('contract_not_found');
    expect((await as(U.cm2.tok).post(`${C}/${k}/clauses/${cl}/remove`)).body.code).toBe('contract_not_found');
    expect((await as(U.ca.tok).get(`${C}/${k}/clauses`)).body).toHaveLength(1);
  });
});
