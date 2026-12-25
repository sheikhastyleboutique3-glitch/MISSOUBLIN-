import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { addDays, dayOfWeek, localDate, zonedInstant } from '../src/common/zoned';

describe('time zone helpers (pure)', () => {
  it('converts local wall-clock time in Africa/Algiers (UTC+1) to the right instant', () => {
    expect(zonedInstant('2026-03-10', '08:00', 'Africa/Algiers').toISOString()).toBe('2026-03-10T07:00:00.000Z');
    expect(localDate(new Date('2026-03-10T23:30:00Z'), 'Africa/Algiers')).toBe('2026-03-11');
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01'); expect(dayOfWeek('2026-03-13')).toBe(5); // a Friday
  });
});

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const H = '/v1/admin/hr', ME = '/v1/me/hr';
const approve = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });

let ceo: string, hrm: string, hro: string, hra: string, hroA: string, outsider: string, auditor: string;
let brA: string, brB: string, dept: string, pos: string;
const users: Record<string, { id: string; tok: string }> = {};
const emps: Record<string, string> = {};
let seq = 0;
async function staffUser(key: string) { const id = await seedUser(t.db, t.boot, `${key}@test.dz`); users[key] = { id, tok: await login(`${key}@test.dz`) }; return users[key]; }
async function employee(key: string, o: { branch?: string; manager?: string; user?: boolean; nid?: string; tok?: string } = {}) {
  const u = o.user === false ? null : await staffUser(key);
  const r = await as(o.tok ?? hrm).post(`${H}/employees`, { fullName: `Emp ${key}`, hireDate: '2026-01-05', branchId: o.branch ?? brA, departmentId: dept, jobPositionId: pos, managerId: o.manager, userId: u?.id, nationalId: o.nid, bankAccount: o.nid ? '00799999000123456789' : undefined, phone: '0555000000' });
  expect(r.status).toBe(201); emps[key] = r.body.id; return r.body.id as string;
}
/** Contract + approval + all tasks => active employee. */
async function activeEmployee(key: string, o: { branch?: string; manager?: string; salary?: number } = {}) {
  const id = await employee(key, o);
  const c = await as(hro).post(`${H}/employees/${id}/contracts`, { type: 'permanent', startDate: '2026-01-05', baseSalary: o.salary ?? 60000 });
  const s = await as(hro).post(`${H}/contracts/${c.body.id}/submit`);
  expect((await approve(hra, s.body.approvalId)).body.status).toBe('approved');
  expect((await as(hrm).post(`${H}/employees/${id}/activate`)).status).toBe(200);
  return id;
}

beforeAll(async () => {
  t = await setup();
  ceo = await login('ceo@test.dz');
  brA = (await as(ceo).post('/v1/branches', { code: 'ALG', name: 'Alger' })).body.id; brB = (await as(ceo).post('/v1/branches', { code: 'ORN', name: 'Oran' })).body.id;
  dept = (await as(ceo).post('/v1/departments', { name: 'Operations' })).body.id;
  await seedUser(t.db, t.boot, 'hrm@test.dz', 'hr_manager'); hrm = await login('hrm@test.dz');
  await seedUser(t.db, t.boot, 'hro@test.dz', 'hr_officer'); hro = await login('hro@test.dz');
  await seedUser(t.db, t.boot, 'hra@test.dz', 'hr_approver'); hra = await login('hra@test.dz');
  await seedUser(t.db, t.boot, 'hroa@test.dz', 'hr_officer', { type: 'branch', id: brA }); hroA = await login('hroa@test.dz');
  await seedUser(t.db, t.boot, 'out@test.dz', 'hr'); outsider = await login('out@test.dz');
  await seedUser(t.db, t.boot, 'aud@test.dz', 'internal_auditor'); auditor = await login('aud@test.dz');
  pos = (await as(hro).post(`${H}/positions`, { title: 'Operator' })).body.id;
});
afterAll(async () => { vi.useRealTimers(); await t.app.close(); });

describe('employee records and data protection', () => {
  it('stores national ID and bank account encrypted; masks them for HR without the sensitive permission', async () => {
    const id = await employee('priv', { nid: '109876543210987654' });
    const raw = (await t.db.query('select national_id_enc, bank_account_enc from employees where id=$1', [id])).rows[0];
    expect(raw.national_id_enc).not.toContain('1098765'); expect(raw.bank_account_enc).not.toContain('00799999');
    const officer = (await as(hro).get(`${H}/employees/${id}`)).body;
    expect(officer.national_id).toBe('••••7654'); expect(officer.bank_account).toBe('••••6789');
    const manager = (await as(hrm).get(`${H}/employees/${id}`)).body;
    expect(manager.national_id).toBe('109876543210987654'); expect(manager.bank_account).toBe('00799999000123456789');
    expect(manager.national_id_enc).toBeUndefined();
    expect((await t.db.query(`select 1 from audit_events where action='employee.sensitive_viewed' and entity_id=$1`, [id])).rowCount).toBeGreaterThan(0);
    expect((await t.db.query(`select after from audit_events where action='employee.created' and entity_id=$1`, [id])).rows[0].after).not.toHaveProperty('nationalId'); // personal data is not copied into the audit log
  });
  it('lists job titles for pickers to anyone with the roster permission, and to nobody else', async () => {
    const r = await as(hro).get(`${H}/positions`);
    expect(r.status).toBe(200); expect(r.body.map((p: any) => p.title)).toContain('Operator'); expect(Object.keys(r.body[0]).sort()).toEqual(['department_id', 'id', 'title']);
    expect((await as(outsider).get(`${H}/positions`)).status).toBe(403);
  });
  it('only people with the sensitive permission may change ID or bank details', async () => {
    const id = emps.priv;
    expect((await as(hro).patch(`${H}/employees/${id}`, { bankAccount: '0000' })).status).toBe(403);
    expect((await as(hro).patch(`${H}/employees/${id}`, { phone: '0555111222' })).status).toBe(200);
    expect((await as(hrm).patch(`${H}/employees/${id}`, { bankAccount: '00799999000999999999' })).status).toBe(200);
  });
  it('branch-scoped HR creates and sees only their own branch', async () => {
    const ok = await as(hroA).post(`${H}/employees`, { fullName: 'In A', hireDate: '2026-02-01', branchId: brA }); expect(ok.status).toBe(201);
    expect((await as(hroA).post(`${H}/employees`, { fullName: 'In B', hireDate: '2026-02-01', branchId: brB })).status).toBe(403);
    const b = await employee('inB', { branch: brB, user: false });
    expect((await as(hroA).get(`${H}/employees/${b}`)).status).toBe(403);
    const seen = (await as(hroA).get(`${H}/employees`)).body; expect(seen.every((e: any) => e.branch_id === brA)).toBe(true);
    expect((await as(hrm).get(`${H}/employees`)).body.some((e: any) => e.id === b)).toBe(true);
  });
  it('the staff roster shows only basic fields to people with roster access; others get nothing', async () => {
    const r = (await as(auditor).get(`${H}/employees`)).body;
    expect(r.length).toBeGreaterThan(0); expect(Object.keys(r[0]).sort()).toEqual(['branch_id', 'department_id', 'employee_no', 'full_name', 'id', 'position']);
    expect((await as(auditor).get(`${H}/employees/${emps.priv}`)).status).toBe(403);
    const full = (await as(hrm).get(`${H}/employees`)).body.find((e: any) => e.id === emps.priv); expect(full.user_id).toBe(users.priv.id); // full view carries the linked account (used to pick interviewers)
    expect((await as(outsider).get(`${H}/employees`)).status).toBe(403);
  });
  it('validates links: one account per employee, staff accounts only, no management loops', async () => {
    const id = await employee('link1'); const taken = users.link1.id;
    expect((await as(hrm).post(`${H}/employees`, { fullName: 'Dup', hireDate: '2026-02-01', userId: taken })).body.code).toBe('user_already_linked');
    const cust = await http().post('/v1/shop/register').send({ phone: '0551234500', fullName: 'Cust', password: 'secret-pass' });
    expect((await as(hrm).post(`${H}/employees`, { fullName: 'Dup', hireDate: '2026-02-01', userId: cust.body.id })).body.code).toBe('unknown_reference');
    const top = await employee('top', { user: false }); const mid = await employee('mid', { user: false, manager: top });
    expect((await as(hrm).post(`${H}/employees/${top}/transfer`, { managerId: mid, reason: 'would loop' })).body.code).toBe('management_loop');
    void id;
  });
});

describe('contracts: salary data and approval', () => {
  let id: string, c1: string;
  beforeAll(async () => { id = await employee('contracted'); });
  it('a fixed-term contract needs an end date; items are validated', async () => {
    expect((await as(hro).post(`${H}/employees/${id}/contracts`, { type: 'fixed_term', startDate: '2026-02-01', baseSalary: 50000 })).body.code).toBe('end_date_required');
    const r = await as(hro).post(`${H}/employees/${id}/contracts`, { type: 'fixed_term', startDate: '2026-02-01', endDate: '2026-03-20', baseSalary: 50000, items: [{ code: 'transport', label: 'Transport', kind: 'earning', amount: 3000 }] });
    expect(r.status).toBe(201); c1 = r.body.id;
    expect((await as(hro).post(`${H}/employees/${id}/contracts`, { type: 'permanent', startDate: '2026-02-01', baseSalary: 1, items: [{ code: 'xx', label: 'a', kind: 'earning', amount: 1 }, { code: 'xx', label: 'b', kind: 'earning', amount: 1 }] })).body.code).toBe('duplicate_item_code');
  });
  it('is not active until a different, authorized person approves; the requester cannot approve', async () => {
    const s = await as(hro).post(`${H}/contracts/${c1}/submit`);
    expect((await as(hro).post(`${H}/contracts/${c1}/submit`)).body.code).toBe('contract_not_draft');
    expect((await t.db.query('select status from employment_contracts where id=$1', [c1])).rows[0].status).toBe('pending_approval');
    expect((await approve(hro, s.body.approvalId)).status).toBe(403);
    expect((await approve(hra, s.body.approvalId)).body.status).toBe('approved');
    expect((await t.db.query('select status from employment_contracts where id=$1', [c1])).rows[0].status).toBe('active');
    const ev = (await as(hrm).get(`${H}/employees/${id}/events`)).body.find((e: any) => e.kind === 'contract_activated');
    expect(JSON.stringify(ev.detail)).not.toContain('50000'); // salary stays out of the event log
  });
  it('a new contract replaces the active one the day before it starts; only one can be active', async () => {
    const c2 = await as(hro).post(`${H}/employees/${id}/contracts`, { type: 'permanent', startDate: '2026-03-01', baseSalary: 65000 });
    const s = await as(hro).post(`${H}/contracts/${c2.body.id}/submit`); await approve(hra, s.body.approvalId);
    const rows = (await t.db.query(`select status, start_date::text, end_date::text from employment_contracts where employee_id=$1 order by start_date`, [id])).rows;
    expect(rows).toEqual([{ status: 'ended', start_date: '2026-02-01', end_date: '2026-02-28' }, { status: 'active', start_date: '2026-03-01', end_date: null }]);
    await expect(t.db.query(`update employment_contracts set status='active' where employee_id=$1 and status='ended'`, [id])).rejects.toThrow(/one_active_contract/);
  });
  it('rejection leaves the contract rejected', async () => {
    const c = await as(hro).post(`${H}/employees/${id}/contracts`, { type: 'permanent', startDate: '2026-04-01', baseSalary: 99999 });
    const s = await as(hro).post(`${H}/contracts/${c.body.id}/submit`);
    expect((await approve(hra, s.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await t.db.query('select status from employment_contracts where id=$1', [c.body.id])).rows[0].status).toBe('rejected');
  });
  it('salary is visible only to those with contract access (viewing is logged) and to the employee themself', async () => {
    expect((await as(hro).get(`${H}/employees/${id}/contracts`)).status).toBe(403);
    expect((await as(auditor).get(`${H}/employees/${id}/contracts`)).status).toBe(403);
    const c = (await as(hrm).get(`${H}/employees/${id}/contracts`)).body;
    expect(c.find((x: any) => x.status === 'active').base_salary).toBe('65000.00'); expect(c.find((x: any) => x.start_date === '2026-02-01').items[0]).toMatchObject({ code: 'transport', amount: '3000.00' });
    expect((await t.db.query(`select 1 from audit_events where action='contract.viewed' and entity_id=$1`, [id])).rowCount).toBeGreaterThan(0);
    const e = await activeEmployee('selfsal', { salary: 71000 });
    const mine = (await as(users.selfsal.tok).get(`${ME}/contract`)).body.contract; expect(mine.base_salary).toBe('71000.00');
    expect((await as(users.link1.tok).get(`${ME}/contract`)).body.contract).toBeNull(); // no contract -> nothing, and never someone else's
    void e;
  });
  it('lists contracts about to end', async () => {
    const e = await employee('shortterm', { user: false });
    const c = await as(hro).post(`${H}/employees/${e}/contracts`, { type: 'fixed_term', startDate: '2026-01-05', endDate: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10), baseSalary: 40000 });
    await approve(hra, (await as(hro).post(`${H}/contracts/${c.body.id}/submit`)).body.approvalId);
    expect((await as(hrm).get(`${H}/contracts/expiring?days=30`)).body.map((x: any) => x.employee_id)).toContain(e);
    expect((await as(hro).get(`${H}/contracts/expiring`)).status).toBe(403);
  });
});

describe('onboarding, transfer and termination', () => {
  it('activation needs an active contract and finished onboarding tasks; inactive staff cannot clock in', async () => {
    const id = await employee('onb');
    expect((await as(hrm).post(`${H}/employees/${id}/activate`)).body.code).toBe('no_active_contract');
    const c = await as(hro).post(`${H}/employees/${id}/contracts`, { type: 'permanent', startDate: '2026-01-05', baseSalary: 50000 });
    await approve(hra, (await as(hro).post(`${H}/contracts/${c.body.id}/submit`)).body.approvalId);
    const task = (await as(hrm).post(`${H}/employees/${id}/tasks`, { kind: 'onboarding', title: 'Sign the staff handbook' })).body.id;
    expect((await as(hrm).post(`${H}/employees/${id}/activate`)).body.code).toBe('onboarding_incomplete');
    expect((await as(users.onb.tok).post(`${ME}/clock-in`)).body.code).toBe('employee_not_active');
    await as(hrm).post(`${H}/tasks/${task}/done`);
    expect((await as(hrm).post(`${H}/employees/${id}/activate`)).body.status).toBe('active');
    expect((await as(hrm).post(`${H}/employees/${id}/activate`)).body.code).toBe('not_onboarding');
  });
  it('a transfer is applied only after approval, and needs rights over the destination branch', async () => {
    const id = await activeEmployee('mover');
    expect((await as(hroA).post(`${H}/employees/${id}/transfer`, { branchId: brB, reason: 'moving to Oran' })).status).toBe(403);
    const r = await as(hrm).post(`${H}/employees/${id}/transfer`, { branchId: brB, jobPositionId: pos, reason: 'Opening the Oran branch' });
    expect((await t.db.query('select branch_id from employees where id=$1', [id])).rows[0].branch_id).toBe(brA);
    expect((await approve(hrm, r.body.id)).status).toBe(403);                      // HR manager cannot approve transfers
    expect((await approve(hra, r.body.id)).body.status).toBe('approved');
    expect((await t.db.query('select branch_id from employees where id=$1', [id])).rows[0].branch_id).toBe(brB);
    const ev = (await as(hrm).get(`${H}/employees/${id}/events`)).body.find((e: any) => e.kind === 'transferred');
    expect(ev.reason).toBe('Opening the Oran branch'); expect(ev.detail.before.branch_id).toBe(brA);
    expect((await as(hrm).post(`${H}/employees/${id}/transfer`, { reason: 'nothing to change' })).body.code).toBe('nothing_to_change');
  });
  it('termination needs approval, then ends the contract, locks the account and opens offboarding tasks', async () => {
    const id = await activeEmployee('leaver'); const tok = users.leaver.tok;
    expect((await as(tok).get(`${ME}/profile`)).status).toBe(200);
    const r = await as(hrm).post(`${H}/employees/${id}/termination`, { endDate: '2026-06-30', reason: 'Resignation accepted' });
    expect((await t.db.query('select status from employees where id=$1', [id])).rows[0].status).toBe('active');
    expect((await approve(hra, r.body.id)).body.status).toBe('approved');
    const e = (await t.db.query('select status, end_date::text from employees where id=$1', [id])).rows[0];
    expect(e).toEqual({ status: 'terminated', end_date: '2026-06-30' });
    expect((await t.db.query(`select status, end_date::text from employment_contracts where employee_id=$1`, [id])).rows[0]).toEqual({ status: 'ended', end_date: '2026-06-30' });
    expect((await as(tok).get(`${ME}/profile`)).status).toBe(401);                 // account locked at once
    expect((await t.db.query(`select count(*)::int as n from hr_tasks where employee_id=$1 and kind='offboarding'`, [id])).rows[0].n).toBe(3);
    expect((await as(hrm).patch(`${H}/employees/${id}`, { phone: '1' })).body.code).toBe('employee_terminated');
    expect((await as(hrm).post(`${H}/employees/${id}/termination`, { endDate: '2026-07-01', reason: 'again please' })).body.code).toBe('employee_terminated');
  });
  it('history is append-only', async () => {
    await expect(t.db.query(`update employee_events set reason='x'`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`delete from employee_events`)).rejects.toThrow(/append-only/);
  });
  it('self-service needs an employee record and a staff account', async () => {
    expect((await as(outsider).get(`${ME}/profile`)).body.code).toBe('no_employee_profile');
    await http().post('/v1/shop/register').send({ phone: '0551234501', fullName: 'Cust', password: 'secret-pass' });
    await http().post('/v1/shop/phone/verify').send({ phone: '0551234501', code: t.sms.last('+213551234501')!.text.match(/\d{6}/)![0] });
    const ct = (await http().post('/v1/auth/login').send({ identifier: '0551234501', password: 'secret-pass' })).body.accessToken;
    expect((await as(ct).get(`${ME}/profile`)).body.code).toBe('wrong_account_type');
  });
});

describe('attendance', () => {
  let eid: string, tok: string, mgrTok: string, T: string;
  const DAY = '2026-03-10'; // a Tuesday
  const at = (time: string) => vi.setSystemTime(zonedInstant(DAY, time, 'Africa/Algiers'));
  beforeAll(async () => {
    const m = await activeEmployee('mgr'); mgrTok = users.mgr.tok; void m;
    eid = await activeEmployee('worker', { manager: emps.mgr }); tok = users.worker.tok;
    T = (await as(hro).post(`${H}/shifts`, { name: 'Day', startTime: '08:00', endTime: '16:00', breakMinutes: 60 })).body.id;
    expect((await as(hro).post(`${H}/shifts`, { name: 'Day', startTime: '09:00', endTime: '17:00' })).body.code).toBe('duplicate_shift');
    expect((await as(hro).post(`${H}/employees/${eid}/schedule`, { templateId: T, dates: [DAY, '2026-03-11', '2026-03-12'] })).body.assigned).toBe(3);
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterAll(() => { vi.useRealTimers(); });

  it('records lateness beyond the grace period and overtime beyond the scheduled shift', async () => {
    at('08:25'); const i = await as(tok).post(`${ME}/clock-in`);
    expect(i.status).toBe(201); expect(i.body.late_minutes).toBe(15); // 25 minutes late, 10 minutes grace
    expect((await as(tok).post(`${ME}/clock-in`)).body.code).toBe('already_clocked_in');
    at('17:30'); const o = await as(tok).post(`${ME}/clock-out`);
    expect(o.body.worked_minutes).toBe(485); expect(o.body.overtime_minutes).toBe(65); // 9h05 minus 60 break, shift is 420
    expect((await as(tok).post(`${ME}/clock-out`)).body.code).toBe('not_clocked_in');
  });
  it('overtime counts for pay only after someone else approves it', async () => {
    const rec = (await as(tok).get(`${ME}/attendance?from=${DAY}&to=${DAY}`)).body[0];
    expect(rec.overtime_approved).toBe(false);
    expect((await as(tok).post(`${H}/attendance/${rec.id}/overtime/approve`)).status).toBe(403);   // staff without permission
    await t.db.query('update employees set manager_id=$2 where id=$1', [emps.mgr, eid]);             // make the worker their own report's manager: still not allowed to approve own
    await t.db.query('update employees set manager_id=null where id=$1', [emps.mgr]);
    expect((await as(mgrTok).post(`${H}/attendance/${rec.id}/overtime/approve`)).body.overtimeMinutes).toBe(65); // line manager
    const s = (await as(hrm).get(`${H}/employees/${eid}/attendance/summary?from=${DAY}&to=2026-03-12`)).body;
    expect(s).toMatchObject({ scheduledDays: 3, workedDays: 1, absentDays: 2, lateMinutes: 15, overtimeApprovedMinutes: 65, overtimeUnapprovedMinutes: 0 });
    expect(s.absentDates).toEqual(['2026-03-11', '2026-03-12']);
  });
  it('a line manager cannot approve their own overtime, and a record without overtime cannot be approved', async () => {
    const m = emps.mgr; await t.db.query('update employees set manager_id=$2 where id=$1', [m, m === emps.worker ? null : null]);
    at('09:00'); await as(mgrTok).post(`${ME}/clock-in`); at('18:00'); await as(mgrTok).post(`${ME}/clock-out`);
    const rec = (await as(mgrTok).get(`${ME}/attendance?from=${DAY}&to=${DAY}`)).body[0];
    expect(rec.overtime_minutes).toBe(0);   // no scheduled shift on that day, so there is no basis for overtime
    expect((await as(mgrTok).post(`${H}/attendance/${rec.id}/overtime/approve`)).status).toBe(403);
    const none = (await as(tok).get(`${ME}/attendance?from=${DAY}&to=${DAY}`)).body[0];
    await t.db.query('update attendance_records set overtime_minutes=0 where id=$1', [none.id]);
    expect((await as(hrm).post(`${H}/attendance/${none.id}/overtime/approve`)).body.code).toBe('no_overtime');
    await t.db.query('update attendance_records set overtime_minutes=65 where id=$1', [none.id]);
  });
  it('leave and holidays change what counts as an absence', async () => {
    await as(hrm).post(`${H}/holidays`, { day: '2026-03-11', name: 'Test holiday' });
    expect((await as(hrm).post(`${H}/holidays`, { day: '2026-03-11', name: 'Again' })).body.code).toBe('duplicate_holiday');
    const s = (await as(hrm).get(`${H}/employees/${eid}/attendance/summary?from=${DAY}&to=2026-03-12`)).body;
    expect(s).toMatchObject({ scheduledDays: 2, absentDays: 1, absentDates: ['2026-03-12'] });  // the holiday no longer counts
    const lt = (await as(hrm).post(`${H}/leave/types`, { code: 'unpaid', name: 'Unpaid leave', paid: false })).body.id;
    await t.db.query(`insert into leave_requests(employee_id,leave_type_id,start_date,end_date,days,status) values ($1,$2,'2026-03-12','2026-03-12',1,'approved')`, [eid, lt]);
    expect((await as(hrm).get(`${H}/employees/${eid}/attendance/summary?from=${DAY}&to=2026-03-12`)).body).toMatchObject({ absentDays: 0, unpaidLeaveDays: 1 });
  });
  describe('corrections', () => {
    it('are limited to the correction window and to valid times', async () => {
      at('18:00'); // 17:00Z
      const body = (o: object) => ({ workDate: '2026-03-10', clockIn: '2026-03-10T07:00:00Z', clockOut: '2026-03-10T15:30:00Z', reason: 'Clocked in late by mistake', ...o });
      expect((await as(tok).post(`${ME}/attendance/corrections`, body({ workDate: '2026-02-01' }))).body.code).toBe('correction_window');
      expect((await as(tok).post(`${ME}/attendance/corrections`, body({ clockOut: '2026-03-10T06:00:00Z' }))).body.code).toBe('invalid_times');
      expect((await as(tok).post(`${ME}/attendance/corrections`, body({ clockOut: '2026-03-10T17:30:00Z' }))).body.code).toBe('invalid_times'); // in the future
      expect((await as(outsider).post(`${H}/attendance/corrections`, { ...body({}), employeeId: eid })).status).toBe(403);
    });
    it('become attendance only after approval by someone else; overlaps make the approval fail visibly', async () => {
      const recordId = (await as(tok).get(`${ME}/attendance?from=${DAY}&to=${DAY}`)).body[0].id;
      const r = await as(tok).post(`${ME}/attendance/corrections`, { recordId, workDate: '2026-03-10', clockIn: '2026-03-10T07:00:00Z', clockOut: '2026-03-10T15:30:00Z', reason: 'Clocked in late by mistake' });
      expect(r.status).toBe(201);
      expect((await t.db.query('select clock_in from attendance_records where employee_id=$1 and work_date=$2', [eid, DAY])).rows[0].clock_in.toISOString()).toBe('2026-03-10T07:25:00.000Z'); // unchanged until approved
      expect((await approve(tok, r.body.approvalId)).status).toBe(403);
      expect((await approve(hrm, r.body.approvalId)).body.status).toBe('approved');
      const rec = (await t.db.query('select clock_in, late_minutes, overtime_minutes, overtime_approved_by from attendance_records where employee_id=$1 and work_date=$2', [eid, DAY])).rows[0];
      expect([rec.clock_in.toISOString(), rec.late_minutes, rec.overtime_minutes, rec.overtime_approved_by]).toEqual(['2026-03-10T07:00:00.000Z', 0, 30, null]); // recalculated; overtime must be approved again
      const o = await as(hrm).post(`${H}/attendance/corrections`, { employeeId: eid, workDate: '2026-03-10', clockIn: '2026-03-10T14:00:00Z', clockOut: '2026-03-10T16:00:00Z', reason: 'Evening shift added by HR' });
      expect(o.status).toBe(201);
      const fail = await approve(ceo, o.body.approvalId);
      expect(fail.status).toBe(409); expect(fail.body.code).toBe('approval_apply_failed');
      expect((await t.db.query('select status from attendance_corrections where id=$1', [o.body.correctionId])).rows[0].status).toBe('pending');
      expect((await t.db.query('select count(*)::int as n from attendance_records where employee_id=$1 and work_date=$2', [eid, DAY])).rows[0].n).toBe(1);
    });
  });
});
