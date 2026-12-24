import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const H = '/v1/admin/hr', ME = '/v1/me/hr';
const approve = (tok: string, id: string) => as(tok).post(`/v1/approvals/${id}/decision`, { decision: 'approved', comment: 'ok' });

let ceo: string, hrm: string, hro: string, hra: string, hroA: string, outsider: string;
let brA: string, brB: string;
const users: Record<string, { id: string; tok: string }> = {}; const emps: Record<string, string> = {};
async function activeEmployee(key: string, o: { branch?: string; manager?: string } = {}) {
  const id = await seedUser(t.db, t.boot, `${key}@test.dz`); users[key] = { id, tok: await login(`${key}@test.dz`) };
  const r = await as(hrm).post(`${H}/employees`, { fullName: `Emp ${key}`, hireDate: '2026-01-05', branchId: o.branch ?? brA, managerId: o.manager, userId: id });
  emps[key] = r.body.id;
  const c = await as(hro).post(`${H}/employees/${r.body.id}/contracts`, { type: 'permanent', startDate: '2026-01-05', baseSalary: 60000 });
  await approve(hra, (await as(hro).post(`${H}/contracts/${c.body.id}/submit`)).body.approvalId);
  expect((await as(hrm).post(`${H}/employees/${r.body.id}/activate`)).status).toBe(200);
  return r.body.id as string;
}
// 2027-03-14 is a Sunday. With a Friday/Saturday weekend, Sun..Thu is five working days.
const SUN = '2027-03-14', THU = '2027-03-18';
let annual: string, sick: string, unpaid: string;

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  brA = (await as(ceo).post('/v1/branches', { code: 'ALG', name: 'Alger' })).body.id; brB = (await as(ceo).post('/v1/branches', { code: 'ORN', name: 'Oran' })).body.id;
  await seedUser(t.db, t.boot, 'hrm@test.dz', 'hr_manager'); hrm = await login('hrm@test.dz');
  await seedUser(t.db, t.boot, 'hro@test.dz', 'hr_officer'); hro = await login('hro@test.dz');
  await seedUser(t.db, t.boot, 'hra@test.dz', 'hr_approver'); hra = await login('hra@test.dz');
  await seedUser(t.db, t.boot, 'hroa@test.dz', 'hr_officer', { type: 'branch', id: brA }); hroA = await login('hroa@test.dz');
  await seedUser(t.db, t.boot, 'out@test.dz', 'hr'); outsider = await login('out@test.dz');
  await activeEmployee('boss'); await activeEmployee('ann', { manager: emps.boss }); await activeEmployee('bea', { manager: emps.boss }); await activeEmployee('orn', { branch: brB });
  annual = (await as(hro).post(`${H}/leave/types`, { code: 'annual', name: 'Annual leave', tracked: true })).body.id;
  sick = (await as(hro).post(`${H}/leave/types`, { code: 'sick', name: 'Sick leave', requiresDocument: true })).body.id;
  unpaid = (await as(hro).post(`${H}/leave/types`, { code: 'unpaid', name: 'Unpaid leave', paid: false })).body.id;
});
afterAll(async () => { await t.app.close(); });

describe('leave', () => {
  it('types are unique; balances come only from the ledger (grants), for tracked types only', async () => {
    expect((await as(hro).post(`${H}/leave/types`, { code: 'annual', name: 'dup' })).body.code).toBe('duplicate_leave_type');
    expect((await as(outsider).post(`${H}/leave/types`, { code: 'x1', name: 'nope' })).status).toBe(403);
    expect((await as(hro).post(`${H}/employees/${emps.ann}/leave/grant`, { leaveTypeId: sick, days: 5, reason: 'not tracked' })).body.code).toBe('leave_type_not_tracked');
    expect((await as(hroA).post(`${H}/employees/${emps.orn}/leave/grant`, { leaveTypeId: annual, days: 5, reason: 'other branch' })).status).toBe(403);
    expect((await as(hro).post(`${H}/employees/${emps.ann}/leave/grant`, { leaveTypeId: annual, days: 20, reason: 'Annual entitlement 2027' })).body.balance).toBe(20);
    expect((await as(hro).post(`${H}/employees/${emps.ann}/leave/grant`, { leaveTypeId: annual, days: -25, reason: 'too much' })).body.code).toBe('insufficient_leave_balance');
    await expect(t.db.query(`update leave_ledger set delta=999`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`delete from leave_ledger`)).rejects.toThrow(/append-only/);
  });
  it('counts working days: weekend (Fri/Sat) and public holidays are skipped', async () => {
    const r = (s: string, e: string) => as(users.ann.tok).post(`${ME}/leave/requests`, { leaveTypeId: unpaid, startDate: s, endDate: e });
    expect((await r('2027-03-19', '2027-03-20')).body.code).toBe('no_working_days');         // Friday-Saturday
    expect((await r(THU, SUN)).body.code).toBe('invalid_date');
    const a = await r('2027-03-18', '2027-03-21'); expect(a.status).toBe(201); expect(a.body.days).toBe('2.0'); // Thu + Sun
    await as(users.ann.tok).post(`${ME}/leave/requests/${a.body.id}/cancel`);
    await as(hro).post(`${H}/holidays`, { day: '2027-03-16', name: 'Test holiday' });
    const b = await r(SUN, THU); expect(b.body.days).toBe('4.0');                           // 5 days minus the holiday
    await as(users.ann.tok).post(`${ME}/leave/requests/${b.body.id}/cancel`);
  });
  let req: string;
  it('checks the available balance (minus pending requests) and refuses overlaps', async () => {
    const r = (s: string, e: string, type = annual) => as(users.ann.tok).post(`${ME}/leave/requests`, { leaveTypeId: type, startDate: s, endDate: e });
    const first = await r(SUN, THU); expect(first.status).toBe(201); req = first.body.id;   // 4 days (holiday on the 16th)
    expect((await r('2027-03-15', '2027-03-15')).body.code).toBe('leave_overlap');
    expect((await r('2027-04-04', '2027-04-29')).body.code).toBe('insufficient_leave_balance'); // ~20 days, only 16 available
    expect((await as(users.ann.tok).get(`${ME}/leave/balances`)).body[0]).toMatchObject({ balance: 20, pending: 4, available: 16 });
  });
  it('is decided by the line manager or HR, never by the employee; outsiders cannot', async () => {
    expect((await as(users.ann.tok).post(`${H}/leave/requests/${req}/decision`, { approve: true })).body.code).toBe('separation_of_duties');
    expect((await as(users.bea.tok).post(`${H}/leave/requests/${req}/decision`, { approve: true })).status).toBe(403);   // colleague
    expect((await as(outsider).post(`${H}/leave/requests/${req}/decision`, { approve: true })).status).toBe(403);
    expect((await as(hroA).post(`${H}/leave/requests/${req}/decision`, { approve: true })).status).toBe(403);           // HR officers do not hold leave approval
    const pend = (await as(users.boss.tok).get(`${H}/leave/pending`)).body; expect(pend.map((x: any) => x.id)).toEqual([req]);
    expect((await as(users.bea.tok).get(`${H}/leave/pending`)).body).toEqual([]);
    const ok = await as(users.boss.tok).post(`${H}/leave/requests/${req}/decision`, { approve: true });
    expect(ok.body.status).toBe('approved');
    expect((await as(users.boss.tok).post(`${H}/leave/requests/${req}/decision`, { approve: true })).body.code).toBe('leave_not_pending');
    expect((await as(hrm).get(`${H}/employees/${emps.ann}/leave/balances`)).body[0].balance).toBe(16);
    const n = (await as(users.ann.tok).get('/v1/notifications')).body.find((x: any) => x.kind === 'leave_approved');
    expect(n.text).toBe('تمت الموافقة على عطلتك من 2027-03-14 حتى 2027-03-18.');           // the employee's own language
    expect((await as(users.bea.tok).get(`${H}/employees/${emps.ann}/leave/balances`)).status).toBe(403); // colleagues cannot read balances
  });
  it('a rejection needs a reason and keeps the balance; documents are checked for leave types that require them', async () => {
    const r = await as(users.bea.tok).post(`${ME}/leave/requests`, { leaveTypeId: sick, startDate: '2027-05-02', endDate: '2027-05-03' });
    expect((await as(users.boss.tok).post(`${H}/leave/requests/${r.body.id}/decision`, { approve: true })).body.code).toBe('document_required');
    expect((await as(users.boss.tok).post(`${H}/leave/requests/${r.body.id}/decision`, { approve: false })).body.code).toBe('reason_required');
    expect((await as(users.boss.tok).post(`${H}/leave/requests/${r.body.id}/decision`, { approve: true, documentVerified: true })).body.status).toBe('approved');
    const u = await as(users.bea.tok).post(`${ME}/leave/requests`, { leaveTypeId: unpaid, startDate: '2027-06-06', endDate: '2027-06-06' });
    expect((await as(users.boss.tok).post(`${H}/leave/requests/${u.body.id}/decision`, { approve: false, note: 'Busy period, please reschedule' })).body.status).toBe('rejected');
    expect((await as(users.bea.tok).get(`${ME}/leave/requests`)).body.find((x: any) => x.id === u.body.id)).toMatchObject({ status: 'rejected', decision_note: 'Busy period, please reschedule' });
  });
  it('cancelling an approved future leave restores the balance; a leave that has started cannot be cancelled', async () => {
    expect((await as(users.bea.tok).post(`${ME}/leave/requests/${req}/cancel`)).status).toBe(404);  // someone else's request
    expect((await as(users.ann.tok).post(`${ME}/leave/requests/${req}/cancel`)).body.status).toBe('cancelled');
    expect((await as(users.ann.tok).get(`${ME}/leave/balances`)).body[0].balance).toBe(20);
    const past = (await t.db.query(`insert into leave_requests(employee_id,leave_type_id,start_date,end_date,days,status) values ($1,$2,'2020-01-05','2020-01-06',2,'approved') returning id`, [emps.ann, annual])).rows[0].id;
    expect((await as(users.ann.tok).post(`${ME}/leave/requests/${past}/cancel`)).body.code).toBe('leave_started');
  });
  it('the leave calendar is limited to the viewer\'s branches', async () => {
    const o = await as(users.orn.tok).post(`${ME}/leave/requests`, { leaveTypeId: unpaid, startDate: SUN, endDate: SUN });
    await as(hrm).post(`${H}/leave/requests/${o.body.id}/decision`, { approve: true });
    await as(users.ann.tok).post(`${ME}/leave/requests`, { leaveTypeId: unpaid, startDate: '2027-03-21', endDate: '2027-03-21' }).then(r => as(users.boss.tok).post(`${H}/leave/requests/${r.body.id}/decision`, { approve: true }));
    const all = (await as(hrm).get(`${H}/leave/calendar?from=2027-03-01&to=2027-03-31`)).body.map((x: any) => x.full_name);
    expect(all).toEqual(expect.arrayContaining(['Emp orn', 'Emp ann']));
    expect(Object.keys((await as(hrm).get(`${H}/leave/calendar?from=2027-03-01&to=2027-03-31`)).body[0]).sort()).toEqual(['employee_id', 'end_date', 'full_name', 'start_date', 'type']); // no reasons shown
  });
});

describe('recruitment', () => {
  let vac: string, cand: string, app: string, interviewer: string, itok: string;
  beforeAll(async () => { interviewer = await seedUser(t.db, t.boot, 'interviewer@test.dz', 'hr_officer'); itok = await login('interviewer@test.dz'); });
  it('candidates can apply only to open vacancies, once', async () => {
    vac = (await as(hro).post(`${H}/vacancies`, { title: 'Cashier', branchId: brA, openings: 1 })).body.id;
    cand = (await as(hro).post(`${H}/candidates`, { fullName: 'Karim Candidate', phone: '0555123123', email: 'karim@example.dz' })).body.id;
    expect((await as(hro).post(`${H}/vacancies/${vac}/applications`, { candidateId: cand })).body.code).toBe('vacancy_not_open');
    expect((await as(hro).post(`${H}/vacancies/${vac}/status`, { status: 'open' })).body.status).toBe('open');
    const a = await as(hro).post(`${H}/vacancies/${vac}/applications`, { candidateId: cand }); expect(a.status).toBe(201); app = a.body.id;
    expect((await as(hro).post(`${H}/vacancies/${vac}/applications`, { candidateId: cand })).body.code).toBe('already_applied');
    expect((await as(outsider).get(`${H}/candidates`)).status).toBe(403);               // candidate data is personal
  });
  it('moves one stage at a time; an offer needs a finished interview', async () => {
    expect((await as(hro).post(`${H}/applications/${app}/advance`, { stage: 'offer' })).body.code).toBe('invalid_stage');
    expect((await as(hro).post(`${H}/applications/${app}/advance`, { stage: 'screening' })).body.stage).toBe('screening');
    const iv = await as(hro).post(`${H}/applications/${app}/interviews`, { scheduledAt: new Date(Date.now() + 86400000).toISOString(), interviewerId: interviewer });
    expect(iv.status).toBe(201);
    expect((await as(hro).post(`${H}/applications/${app}/advance`, { stage: 'offer' })).body.code).toBe('interview_required');
    expect((await as(hro).post(`${H}/interviews/${iv.body.id}/evaluation`, { score: 4, evaluation: 'Strong communication, quick learner' })).status).toBe(404); // only the interviewer
    expect((await as(itok).get(`${H}/interviews/mine`)).body).toHaveLength(1);
    expect((await as(itok).post(`${H}/interviews/${iv.body.id}/evaluation`, { score: 4, evaluation: 'Strong communication, quick learner' })).body.status).toBe('done');
    expect((await as(itok).post(`${H}/interviews/${iv.body.id}/evaluation`, { score: 5, evaluation: 'Changing my mind afterwards' })).body.code).toBe('interview_not_scheduled');
    expect((await as(hro).post(`${H}/applications/${app}/advance`, { stage: 'offer' })).body.stage).toBe('offer');
    expect((await as(hro).get(`${H}/vacancies/${vac}/applications`)).body[0]).toMatchObject({ stage: 'offer', avg_score: 4 });
  });
  it('only people with the decision permission hire; hiring creates an onboarding employee; the vacancy cannot overfill', async () => {
    expect((await as(hro).post(`${H}/applications/${app}/decision`, { decision: 'hire', reason: 'Good fit', hireDate: '2027-02-01' })).status).toBe(403);
    expect((await as(hrm).post(`${H}/applications/${app}/decision`, { decision: 'hire', reason: 'Good fit' })).body.code).toBe('invalid_date');
    const h = await as(hrm).post(`${H}/applications/${app}/decision`, { decision: 'hire', reason: 'Good fit', hireDate: '2027-02-01' });
    expect(h.body).toMatchObject({ stage: 'hired' }); expect(h.body.employeeNo).toMatch(/^EMP-\d{5}$/);
    const e = (await as(hrm).get(`${H}/employees/${h.body.employeeId}`)).body;
    expect(e).toMatchObject({ full_name: 'Karim Candidate', status: 'onboarding', branch_id: brA, phone: '0555123123' });
    const c2 = (await as(hro).post(`${H}/candidates`, { fullName: 'Second Candidate' })).body.id;
    const a2 = (await as(hro).post(`${H}/vacancies/${vac}/applications`, { candidateId: c2 })).body.id;
    await as(hro).post(`${H}/applications/${a2}/advance`, { stage: 'screening' });
    const iv = await as(hro).post(`${H}/applications/${a2}/interviews`, { scheduledAt: new Date(Date.now() + 86400000).toISOString(), interviewerId: interviewer });
    await as(itok).post(`${H}/interviews/${iv.body.id}/evaluation`, { score: 3, evaluation: 'Average, needs more experience' });
    await as(hro).post(`${H}/applications/${a2}/advance`, { stage: 'offer' });
    expect((await as(hrm).post(`${H}/applications/${a2}/decision`, { decision: 'hire', reason: 'Second one', hireDate: '2027-02-01' })).body.code).toBe('vacancy_full');
    expect((await as(hrm).post(`${H}/applications/${a2}/decision`, { decision: 'reject', reason: 'Position filled by another candidate' })).body.stage).toBe('rejected');
    expect((await as(hrm).post(`${H}/applications/${a2}/decision`, { decision: 'reject', reason: 'Again please' })).body.code).toBe('invalid_stage');
    expect((await as(hrm).post(`${H}/applications/${app}/decision`, { decision: 'reject', reason: 'Too late to reject' })).body.code).toBe('invalid_stage');
  });
});
