import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

// Dates, amounts and names are test fixtures.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const C = '/v1/admin/contracts', AS = '/v1/admin/assets';
let ceo: string, cm: string, cm2: string, ca: string, combo: string, am: string, aa: string, amCombo: string, none: string;
let cmId: string, employee: string, inactiveEmployee: string;

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  const mk = async (email: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, email); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); return { id, tok: await login(email) }; };
  const u = { cm: await mk('cm@test.dz', ['contract_manager']), cm2: await mk('cm2@test.dz', ['contract_manager']), ca: await mk('ca@test.dz', ['contract_approver']), combo: await mk('combo@test.dz', ['contract_manager', 'contract_approver']),
    am: await mk('am@test.dz', ['asset_manager']), aa: await mk('aa@test.dz', ['asset_approver']), amc: await mk('amc@test.dz', ['asset_manager', 'asset_approver']), none: await mk('none@test.dz', []) };
  cm = u.cm.tok; cmId = u.cm.id; cm2 = u.cm2.tok; ca = u.ca.tok; combo = u.combo.tok; am = u.am.tok; aa = u.aa.tok; amCombo = u.amc.tok; none = u.none.tok;
  const emp = async (no: string, status: string) => (await t.db.query(`insert into employees(company_id,employee_no,full_name,hire_date,status) values ($1,$2,$2,'2024-01-01',$3) returning id`, [t.boot.companyId, no, status])).rows[0].id;
  employee = await emp('E-1', 'active'); inactiveEmployee = await emp('E-2', 'terminated');
});
afterAll(async () => { await t.app.close(); });

const draft = (tok: string, o: object = {}) => as(tok).post(C, { title: 'Premises lease', kind: 'lease', counterparty: 'Landlord Ltd', startDate: day(-30), endDate: day(335), renewalNoticeDays: 60, value: 120000, summary: 'Initial terms', documentRef: 'scan-001', ...o });
async function active(o: object = {}) { const c = await draft(cm, o); const s = await as(cm).post(`${C}/${c.body.id}/submit`); expect((await decide(ca, s.body.approvalId)).body.status).toBe('approved'); return c.body.id as string; }

describe('contracts', () => {
  it('a contract is a draft with version 1; it becomes active only when approved by someone else', async () => {
    const c = await draft(cm); expect(c.status).toBe(201); expect(c.body.status).toBe('draft');
    expect((await as(cm).get(`${C}/${c.body.id}`)).body.versions.length).toBe(1);
    expect((await as(cm).post(`${C}/${c.body.id}/amendments`, { newValue: 5, summary: 'Not active yet' })).body.code).toBe('contract_not_active');
    const s = await as(cm).post(`${C}/${c.body.id}/submit`); expect(s.body.status).toBe('pending_approval');
    expect((await as(cm).post(`${C}/${c.body.id}/submit`)).body.code).toBe('contract_not_draft');
    expect((await decide(cm, s.body.approvalId)).status).toBe(403);                      // no approval permission
    expect((await decide(ca, s.body.approvalId)).body.status).toBe('approved');
    expect((await as(cm).get(`${C}/${c.body.id}`)).body.status).toBe('active');
  });
  it('whoever drafted a contract cannot approve it, even when another person submitted it', async () => {
    const c = await draft(combo); const s = await as(cm).post(`${C}/${c.body.id}/submit`);
    expect((await decide(combo, s.body.approvalId)).body.code).toBe('separation_of_duties');
    expect((await decide(ca, s.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await as(cm).get(`${C}/${c.body.id}`)).body.status).toBe('rejected');
  });
  it('rejects an end date before the start date and an unknown owner', async () => {
    expect((await draft(cm, { endDate: day(-60) })).body.code).toBe('contract_dates_invalid');
    expect((await draft(cm, { ownerId: '00000000-0000-4000-8000-000000000000' })).body.code).toBe('owner_invalid');
    expect((await draft(none)).status).toBe(403);
  });
  it('a confidential contract does not exist for people without the permission, who are not its owner or creator', async () => {
    const c = await draft(cm, { title: 'Secret partnership', confidential: true });
    expect((await as(cm2).get(`${C}/${c.body.id}`)).status).toBe(404);
    expect((await as(cm2).get(C)).body.some((x: any) => x.id === c.body.id)).toBe(false);
    expect((await as(cm).get(`${C}/${c.body.id}`)).status).toBe(200);                    // creator
    expect((await as(ca).get(`${C}/${c.body.id}`)).status).toBe(200);                    // has contracts.confidential.read
    expect((await as(ca).get(C)).body.some((x: any) => x.id === c.body.id)).toBe(true);
    expect((await as(cm2).get(`${C}/expiring?days=1000`)).body.some((x: any) => x.id === c.body.id)).toBe(false);
  });
  it('terms change only through an approved amendment; every version is kept and cannot be edited', async () => {
    const id = await active();
    const a = await as(cm).post(`${C}/${id}/amendments`, { newEndDate: day(700), newValue: 150000, summary: 'Extended by one year', documentRef: 'scan-002' }); expect(a.status).toBe(201);
    expect((await as(cm).post(`${C}/${id}/amendments`, { newValue: 1, summary: 'A second one' })).body.code).toBe('amendment_pending');
    expect((await as(cm).get(`${C}/${id}`)).body.end_date).toBe(day(335));                // unchanged until approved
    expect((await decide(cm, a.body.approvalId)).status).toBe(403);
    expect((await decide(ca, a.body.approvalId)).body.status).toBe('approved');
    const g = (await as(cm).get(`${C}/${id}`)).body;
    expect(g.end_date).toBe(day(700)); expect(g.value).toBe('150000.00'); expect(g.versions.map((v: any) => [v.version_no, v.value])).toEqual([[1, '120000.00'], [2, '150000.00']]);
    await expect(t.db.query('update legal_contract_versions set summary=$1 where contract_id=$2', ['edited', id])).rejects.toThrow();
    await expect(t.db.query('delete from legal_contract_versions where contract_id=$1', [id])).rejects.toThrow();
  });
  it('a rejected amendment changes nothing; the requester cannot approve their own; an end date before the start is refused', async () => {
    const id = await active();
    expect((await as(cm).post(`${C}/${id}/amendments`, { newEndDate: day(-100), summary: 'Bad date here' })).body.code).toBe('contract_dates_invalid');
    const a = await as(cm).post(`${C}/${id}/amendments`, { newValue: 999, summary: 'Raise the value' });
    expect((await decide(ca, a.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await as(cm).get(`${C}/${id}`)).body.value).toBe('120000.00');
    const own = await as(combo).post(`${C}/${id}/amendments`, { newValue: 5, summary: 'My own change' });
    expect((await decide(combo, own.body.approvalId)).body.code).toBe('separation_of_duties');
  });
  it('termination needs the approval permission and a reason, and happens once', async () => {
    const id = await active();
    expect((await as(cm).post(`${C}/${id}/terminate`, { reason: 'Supplier closed down' })).status).toBe(403);
    expect((await as(ca).post(`${C}/${id}/terminate`, { reason: 'x' })).status).toBe(400);
    expect((await as(ca).post(`${C}/${id}/terminate`, { reason: 'Supplier closed down' })).body.status).toBe('terminated');
    expect((await as(ca).post(`${C}/${id}/terminate`, { reason: 'Supplier closed down' })).body.code).toBe('contract_not_active');
  });
  it('expiry: lists contracts ending soon, flags the renewal-notice window, marks past-end ones expired, and notifies the owner once a day', async () => {
    const soon = await active({ title: 'Ends soon', startDate: day(-100), endDate: day(10), renewalNoticeDays: 15 });
    const far = await active({ title: 'Ends far away', endDate: day(300) });
    const past = await active({ title: 'Already over', startDate: day(-400), endDate: day(-5) });
    const list = (await as(cm).get(`${C}/expiring`)).body; const ids = list.map((x: any) => x.id);
    expect(ids).toContain(soon); expect(ids).toContain(past); expect(ids).not.toContain(far);
    expect(list.find((x: any) => x.id === soon)).toMatchObject({ days_left: 10, renewal_notice_due: true, effective_status: 'active' });
    expect(list.find((x: any) => x.id === past)).toMatchObject({ effective_status: 'expired', status: 'active' });
    const before = Number((await t.db.query('select count(*)::int as n from notifications where user_id=$1', [cmId])).rows[0].n);
    expect((await as(cm).post(`${C}/expiry-check`)).body.notified).toBe(2);
    expect((await as(cm).post(`${C}/expiry-check`)).body.notified).toBe(0);              // idempotent within the day
    const n = (await t.db.query(`select kind, params from notifications where user_id=$1 order by created_at`, [cmId])).rows.slice(before);
    expect(n.map((x: any) => x.kind).sort()).toEqual(['contract_expired', 'contract_expiring']);
    expect((await as(none).post(`${C}/expiry-check`)).status).toBe(403);
  });
  it('every step is audited', async () => {
    for (const a of ['contract.created', 'contract.amendment_requested', 'contract.terminated']) expect(Number((await t.db.query('select count(*)::int as n from audit_events where action=$1', [a])).rows[0].n), a).toBeGreaterThan(0);
  });
});

describe('fixed assets', () => {
  let cat: string;
  const reg = (tok: string, o: object = {}) => as(tok).post(AS, { name: 'Laptop', categoryId: cat, serialNo: `SN-${Math.random()}`, acquisitionDate: day(-100), acquisitionCost: 90000, ...o });
  beforeAll(async () => { cat = (await as(am).post(`${AS}/categories`, { code: 'IT', name: 'IT equipment' })).body.id; });

  it('registers an asset with a number; the same serial in a category is refused; permission is required', async () => {
    const a = await reg(am, { serialNo: 'SN-FIXED' }); expect(a.status).toBe(201); expect(a.body.assetNo).toMatch(/^AST-\d{6}$/);
    expect((await reg(am, { serialNo: 'SN-FIXED' })).body.code).toBe('serial_exists');
    expect((await reg(none)).status).toBe(403);
    expect((await as(am).post(`${AS}/categories`, { code: 'IT', name: 'Again' })).body.code).toBe('category_exists');
  });
  it('custody: one holder at a time, only active employees, full history, shown by employee', async () => {
    const a = (await reg(am)).body.id;
    expect((await as(am).post(`${AS}/${a}/assign`, { employeeId: inactiveEmployee, conditionOut: 'New' })).body.code).toBe('employee_not_active');
    const holders = (await as(am).get(`${AS}/holders`)).body.map((h: any) => h.id); expect(holders).toContain(employee); expect(holders).not.toContain(inactiveEmployee); // the picker offers only people who can receive it
    expect((await as(aa).get(`${AS}/holders`)).status).toBe(403);
    expect((await as(am).post(`${AS}/${a}/assign`, { employeeId: employee, conditionOut: 'New, charger included' })).body.status).toBe('assigned');
    expect((await as(am).post(`${AS}/${a}/assign`, { employeeId: employee, conditionOut: 'Again' })).body.code).toBe('asset_not_available');
    expect((await as(am).get(`${AS}/held-by/${employee}`)).body.map((x: any) => x.id)).toEqual([a]);
    expect((await as(am).get(AS)).body.find((x: any) => x.id === a).held_by).toBe('E-1');
    await expect(t.db.query(`insert into asset_assignments(asset_id,employee_id,assigned_by,condition_out) values ($1,$2,$3,'x')`, [a, employee, cmId])).rejects.toThrow(); // database also refuses a second open holder
    expect((await as(am).post(`${AS}/${a}/return`, { conditionIn: 'Scratched lid' })).body.status).toBe('in_stock');
    expect((await as(am).post(`${AS}/${a}/return`, { conditionIn: 'Again' })).body.code).toBe('asset_not_assigned');
    const g = (await as(am).get(`${AS}/${a}`)).body; expect(g.assignments.length).toBe(1); expect(g.assignments[0].condition_in).toBe('Scratched lid');
    expect((await as(am).get(`${AS}/held-by/${employee}`)).body).toEqual([]);
  });
  it('maintenance: needs the asset back first, blocks assignment, and a next-due date feeds the due list', async () => {
    const a = (await reg(am)).body.id;
    await as(am).post(`${AS}/${a}/assign`, { employeeId: employee, conditionOut: 'New' });
    expect((await as(am).post(`${AS}/${a}/maintenance`, { kind: 'repair', description: 'Screen flicker' })).body.code).toBe('asset_not_available');
    await as(am).post(`${AS}/${a}/return`, { conditionIn: 'OK' });
    expect((await as(am).post(`${AS}/${a}/maintenance`, { kind: 'repair', description: 'Screen flicker' })).body.status).toBe('in_maintenance');
    expect((await as(am).post(`${AS}/${a}/assign`, { employeeId: employee, conditionOut: 'x1' })).body.code).toBe('asset_not_available');
    expect((await as(am).post(`${AS}/${a}/maintenance/close`, { cost: 4500, nextDueOn: day(20) })).body.status).toBe('in_stock');
    expect((await as(am).post(`${AS}/${a}/maintenance/close`, {})).body.code).toBe('asset_not_in_maintenance');
    expect((await as(am).get(`${AS}/maintenance-due?days=30`)).body.map((x: any) => x.id)).toContain(a);
    expect((await as(am).get(`${AS}/maintenance-due?days=5`)).body.map((x: any) => x.id)).not.toContain(a);
  });
  it('disposal needs approval from someone else, only for an asset in stock; rejection puts it back; disposed assets are final', async () => {
    const a = (await reg(am)).body.id;
    await as(am).post(`${AS}/${a}/assign`, { employeeId: employee, conditionOut: 'New' });
    expect((await as(am).post(`${AS}/${a}/disposal`, { kind: 'scrapped', reason: 'Broken beyond repair' })).body.code).toBe('asset_not_available'); // still with an employee
    await as(am).post(`${AS}/${a}/return`, { conditionIn: 'Broken' });
    expect((await as(aa).post(`${AS}/${a}/disposal`, { kind: 'scrapped', reason: 'Broken beyond repair' })).status).toBe(403); // approvers cannot request
    const r = await as(am).post(`${AS}/${a}/disposal`, { kind: 'scrapped', reason: 'Broken beyond repair' }); expect(r.body.status).toBe('disposal_pending');
    expect((await as(am).post(`${AS}/${a}/assign`, { employeeId: employee, conditionOut: 'x2' })).body.code).toBe('asset_not_available');
    expect((await decide(am, r.body.approvalId)).status).toBe(403);
    expect((await decide(aa, r.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await as(am).get(`${AS}/${a}`)).body).toMatchObject({ status: 'in_stock', disposal_kind: null });
    const own = await as(amCombo).post(`${AS}/${a}/disposal`, { kind: 'sold', reason: 'Sold to a staff member', proceeds: 20000 });
    expect((await decide(amCombo, own.body.approvalId)).body.code).toBe('separation_of_duties');
    expect((await decide(aa, own.body.approvalId)).body.status).toBe('approved');
    const g = (await as(am).get(`${AS}/${a}`)).body; expect(g).toMatchObject({ status: 'disposed', disposal_kind: 'sold', disposal_proceeds: '20000.00' });
    expect((await as(am).post(`${AS}/${a}/assign`, { employeeId: employee, conditionOut: 'x3' })).body.code).toBe('asset_not_available');
    expect((await as(am).get(`${AS}/maintenance-due?days=9999`)).body.map((x: any) => x.id)).not.toContain(a);
  });
  it('asset actions are audited', async () => {
    for (const a of ['asset.registered', 'asset.assigned', 'asset.returned', 'asset.maintenance_opened', 'asset.maintenance_closed', 'asset.disposal_requested'])
      expect(Number((await t.db.query('select count(*)::int as n from audit_events where action=$1', [a])).rows[0].n), a).toBeGreaterThan(0);
  });
});
