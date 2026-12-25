import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { applyRules, bracketTax, RuleDef, validateRuleDef } from '../src/modules/payroll/rules.engine';

// ---------------------------------------------------------------------------------------------
// IMPORTANT: every rate, bracket and contribution below is a TEST FIXTURE chosen only so the
// arithmetic is easy to check. None of it is an Algerian legal rate. The system ships with no rules.
// ---------------------------------------------------------------------------------------------
const rule = (o: Partial<RuleDef> & Pick<RuleDef, 'seq' | 'code' | 'calc'>): RuleDef => ({ label: o.code, kind: 'deduction', base: { from: 'gross', subtract: [] }, value: null, brackets: null, min: null, max: null, statutory: false, legalReference: null, ...o });

describe('rule engine (pure, with invented test rates)', () => {
  const brackets = [{ upTo: 30000, rate: 0 }, { upTo: 60000, rate: 20 }, { upTo: null, rate: 30 }];
  it('applies progressive brackets slice by slice, in centimes', () => {
    expect(bracketTax(2_500_000, brackets)).toBe(0);               // 25,000: all in the 0% slice
    expect(bracketTax(5_670_000, brackets)).toBe(534_000);          // 56,700: 26,700 x 20%
    expect(bracketTax(8_000_000, brackets)).toBe(600_000 + 600_000); // 80,000: 30,000 x 20% + 20,000 x 30%
  });
  it('percent, fixed, min and max; a rule can build on the result of an earlier rule', () => {
    const r = applyRules([
      rule({ seq: 1, code: 'a', calc: 'percent', value: 10 }),
      rule({ seq: 2, code: 'b', calc: 'percent', value: 50, base: { from: 'gross', subtract: ['a'] } }),
      rule({ seq: 3, code: 'c', calc: 'fixed', value: 123.45 }),
      rule({ seq: 4, code: 'd', calc: 'percent', value: 1, min: 500, max: 800 }),
      rule({ seq: 5, code: 'e', calc: 'percent', value: 90, max: 100 }),
    ], { baseSalaryCents: 5_000_000, grossCents: 6_000_000 });
    const by = Object.fromEntries(r.lines.map(l => [l.code, l.amountCents]));
    expect(by).toEqual({ a: 600_000, b: 2_700_000, c: 12_345, d: 60_000, e: 10_000 });
  });
  it('an earning rule raises gross for the rules after it; employer costs never reduce pay', () => {
    const r = applyRules([
      rule({ seq: 1, code: 'allowance', calc: 'fixed', value: 1000, kind: 'earning' }),
      rule({ seq: 2, code: 'contrib', calc: 'percent', value: 10 }),
      rule({ seq: 3, code: 'employer', calc: 'percent', value: 25, kind: 'employer_cost' }),
    ], { baseSalaryCents: 5_000_000, grossCents: 5_000_000 });
    expect(r.grossCents).toBe(5_100_000); expect(r.lines.find(l => l.code === 'contrib')!.amountCents).toBe(510_000);
  });
  it('the base can be the base salary, and can exclude the built-in absence line', () => {
    const r = applyRules([rule({ seq: 1, code: 'x', calc: 'percent', value: 10, base: { from: 'base_salary', subtract: [] } }), rule({ seq: 2, code: 'y', calc: 'percent', value: 10, base: { from: 'gross', subtract: ['absence'] } })],
      { baseSalaryCents: 1_000_000, grossCents: 1_200_000, preLines: { absence: 200_000 } });
    expect(r.lines.map(l => l.amountCents)).toEqual([100_000, 100_000]);
  });
  it('never goes negative when the base is smaller than what is subtracted', () => {
    expect(applyRules([rule({ seq: 1, code: 'a', calc: 'fixed', value: 50 }), rule({ seq: 2, code: 'b', calc: 'percent', value: 10, base: { from: 'gross', subtract: ['a'] } })], { baseSalaryCents: 100, grossCents: 100 }).lines[1].amountCents).toBe(0);
  });
  it('validates rule definitions', () => {
    const d = (o: object) => ({ code: 'r1', calc: 'percent' as const, value: 10, brackets: null, base: { from: 'gross' as const, subtract: [] as string[] }, statutory: false, legalReference: null, min: null, max: null, ...o });
    expect(validateRuleDef(d({}), [])).toBeNull();
    expect(validateRuleDef(d({ code: 'overtime' }), [])).toBe('reserved_rule_code');
    expect(validateRuleDef(d({ statutory: true }), [])).toBe('legal_reference_required');
    expect(validateRuleDef(d({ statutory: true, legalReference: 'Act 83-11 art. 1' }), [])).toBeNull();
    expect(validateRuleDef(d({ base: { from: 'gross', subtract: ['nope'] } }), ['a'])).toBe('unknown_base_reference');
    expect(validateRuleDef(d({ base: { from: 'gross', subtract: ['a', 'absence'] } }), ['a'])).toBeNull();
    expect(validateRuleDef(d({ value: 101 }), [])).toBe('invalid_rule');
    expect(validateRuleDef(d({ min: 5, max: 1 }), [])).toBe('invalid_rule');
    expect(validateRuleDef(d({ calc: 'brackets', value: null, brackets: [{ upTo: 100, rate: 0 }, { upTo: 50, rate: 10 }, { upTo: null, rate: 20 }] }), [])).toBe('invalid_brackets');
    expect(validateRuleDef(d({ calc: 'brackets', value: null, brackets: [{ upTo: 100, rate: 0 }] }), [])).toBe('invalid_brackets'); // must end open
    expect(validateRuleDef(d({ calc: 'brackets', value: null, brackets }), [])).toBeNull();
  });
});

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const H = '/v1/admin/hr', P = '/v1/admin/payroll';
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
let ceo: string, hrm: string, hro: string, hra: string, po: string, pr: string, fin: string, apr: string, combo: string, outsider: string;
const users: Record<string, { id: string; tok: string }> = {}; const emps: Record<string, string> = {};
const num = (s: string) => Number(s);

async function activeEmployee(key: string, o: { salary: number; hire?: string; start?: string; items?: object[] }) {
  const uid = await seedUser(t.db, t.boot, `${key}@test.dz`); users[key] = { id: uid, tok: await login(`${key}@test.dz`) };
  const r = await as(hrm).post(`${H}/employees`, { fullName: `Emp ${key}`, hireDate: o.hire ?? '2026-01-05', userId: uid, bankAccount: `0079999900${key.length}000${key.charCodeAt(1)}` });
  emps[key] = r.body.id;
  const c = await as(hro).post(`${H}/employees/${r.body.id}/contracts`, { type: 'permanent', startDate: o.start ?? '2026-01-05', baseSalary: o.salary, items: o.items });
  await decide(hra, (await as(hro).post(`${H}/contracts/${c.body.id}/submit`)).body.approvalId);
  expect((await as(hrm).post(`${H}/employees/${r.body.id}/activate`)).status).toBe(200);
}
let approverId: string;
const record = (emp: string, day: string, extra: { overtime?: number; approved?: boolean } = {}) =>
  t.db.query(`insert into attendance_records(employee_id,work_date,clock_in,clock_out,method,worked_minutes,overtime_minutes,overtime_approved_by) values ($1,$2,$3,$4,'device',420,$5,$6)`,
    [emp, day, `${day}T07:00:00Z`, `${day}T14:00:00Z`, extra.overtime ?? 0, extra.approved ? approverId : null]);

let ruleSet: string, run: string;
beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  approverId = await seedUser(t.db, t.boot, 'hrm@test.dz', 'hr_manager'); hrm = await login('hrm@test.dz');
  await seedUser(t.db, t.boot, 'hro@test.dz', 'hr_officer'); hro = await login('hro@test.dz');
  await seedUser(t.db, t.boot, 'hra@test.dz', 'hr_approver'); hra = await login('hra@test.dz');
  await seedUser(t.db, t.boot, 'po@test.dz', 'payroll_officer'); po = await login('po@test.dz');
  await seedUser(t.db, t.boot, 'pr@test.dz', 'payroll_reviewer'); pr = await login('pr@test.dz');
  await seedUser(t.db, t.boot, 'fin@test.dz', 'finance_payroll'); fin = await login('fin@test.dz');
  await seedUser(t.db, t.boot, 'apr@test.dz', 'payroll_approver'); apr = await login('apr@test.dz');
  const cid = await seedUser(t.db, t.boot, 'combo@test.dz', 'payroll_officer'); await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [cid, t.boot.roleIds.finance_payroll, 'company']); combo = await login('combo@test.dz');
  await seedUser(t.db, t.boot, 'out@test.dz', 'hr'); outsider = await login('out@test.dz');
  const tpl = (await as(hro).post(`${H}/shifts`, { name: 'Day', startTime: '08:00', endTime: '15:00' })).body.id;
  await activeEmployee('w1', { salary: 60000, items: [{ code: 'transport', label: 'Transport allowance', kind: 'earning', amount: 3000 }] });
  await activeEmployee('w2', { salary: 45000 });
  await activeEmployee('w3', { salary: 31000, hire: '2026-03-16', start: '2026-03-16' });
  await as(hro).post(`${H}/employees/${emps.w1}/schedule`, { templateId: tpl, dates: ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'] });
  await as(hro).post(`${H}/employees/${emps.w2}/schedule`, { templateId: tpl, dates: ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'] });
  for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']) await record(emps.w1, d, d === '2026-03-02' ? { overtime: 120, approved: true } : {}); // w1 absent on 03-06
  for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) await record(emps.w2, d);
});
afterAll(async () => { await t.app.close(); });

describe('rule sets: configurable, approved by two people, frozen afterwards', () => {
  it('payroll cannot run without an approved rule set', async () => {
    run = (await as(po).post(`${P}/runs`, { periodStart: '2026-03-01' })).body.id;
    expect((await as(po).post(`${P}/runs/${run}/calculate`)).body.code).toBe('no_active_rule_set');
    expect((await as(po).post(`${P}/runs`, { periodStart: '2026-03-01' })).body.code).toBe('run_exists');
    expect((await as(po).post(`${P}/runs`, { periodStart: '2026-03-15' })).status).toBe(400);
    expect((await as(outsider).post(`${P}/runs`, { periodStart: '2026-04-01' })).status).toBe(403);
  });
  it('rules are validated; a statutory rule needs its legal reference', async () => {
    ruleSet = (await as(po).post(`${P}/rule-sets`, { name: 'TEST FIXTURE rules', effectiveFrom: '2026-01-01', legalNote: 'Invented numbers for tests only' })).body.id;
    const add = (b: object) => as(po).post(`${P}/rule-sets/${ruleSet}/rules`, b);
    expect((await add({ code: 'test_social', label: 'Test contribution', kind: 'deduction', calc: 'percent', value: 10, statutory: true })).body.code).toBe('legal_reference_required');
    expect((await add({ code: 'test_social', label: 'Test contribution', kind: 'deduction', calc: 'percent', value: 10, statutory: true, legalReference: 'TEST ONLY - not a legal reference' })).status).toBe(201);
    expect((await add({ code: 'test_social', label: 'again', kind: 'deduction', calc: 'percent', value: 1 })).body.code).toBe('duplicate_rule_code');
    expect((await add({ code: 'test_tax', label: 'Test tax', kind: 'deduction', calc: 'brackets', brackets: [{ upTo: 30000, rate: 0 }, { upTo: 60000, rate: 20 }, { upTo: null, rate: 30 }], subtract: ['test_social'] })).status).toBe(201);
    expect((await add({ code: 'test_bad', label: 'bad', kind: 'deduction', calc: 'percent', value: 5, subtract: ['missing'] })).body.code).toBe('unknown_base_reference');
    expect((await add({ code: 'test_employer', label: 'Test employer charge', kind: 'employer_cost', calc: 'percent', value: 25 })).status).toBe(201);
    expect((await as(hro).post(`${P}/rule-sets/${ruleSet}/rules`, { code: 'zzz', label: 'xx', kind: 'deduction', calc: 'fixed', value: 1 })).status).toBe(403);
  });
  it('needs two different approvers; the author cannot approve; afterwards the rules are frozen', async () => {
    const s = await as(po).post(`${P}/rule-sets/${ruleSet}/submit`); expect(s.status).toBe(200);
    expect((await decide(po, s.body.approvalId)).status).toBe(403);
    expect((await decide(apr, s.body.approvalId)).body.status).toBe('pending');
    expect((await decide(apr, s.body.approvalId)).status).toBe(403);                            // level 2 needs someone else
    expect((await decide(ceo, s.body.approvalId)).body.status).toBe('approved');
    expect((await as(po).get(`${P}/rule-sets`)).body[0]).toMatchObject({ status: 'active' });
    expect((await as(po).post(`${P}/rule-sets/${ruleSet}/rules`, { code: 'late', label: 'xx', kind: 'deduction', calc: 'fixed', value: 1 })).body.code).toBe('rule_set_frozen');
    await expect(t.db.query(`update payroll_rules set value=99 where rule_set_id=$1`, [ruleSet])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`delete from payroll_rules where rule_set_id=$1`, [ruleSet])).rejects.toThrow(/frozen/);
  });
  it('a rejected rule set returns to draft and can be edited again; two sets cannot start on the same date', async () => {
    const s2 = (await as(po).post(`${P}/rule-sets`, { name: 'Second', effectiveFrom: '2026-06-01' })).body.id;
    const sub = await as(po).post(`${P}/rule-sets/${s2}/submit`);
    expect((await decide(apr, sub.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await as(po).post(`${P}/rule-sets/${s2}/rules`, { code: 'ok_rule', label: 'xx', kind: 'deduction', calc: 'fixed', value: 1 })).status).toBe(201);
    const dup = (await as(po).post(`${P}/rule-sets`, { name: 'Same date', effectiveFrom: '2026-01-01' })).body.id;
    expect((await as(po).post(`${P}/rule-sets/${dup}/submit`)).body.code).toBe('rule_set_date_taken');
  });
});

describe('Scenario B: employee payroll, step by step', () => {
  let items: Record<string, any>;
  it('step 5: adjustments and advances are approved by someone else before they count', async () => {
    const adj = await as(po).post(`${P}/adjustments`, { employeeId: emps.w2, periodStart: '2026-03-01', kind: 'bonus', label: 'Performance bonus', amount: 5000 });
    expect(adj.status).toBe(201); expect((await decide(po, adj.body.approvalId)).status).toBe(403);
    expect((await as(po).get(`${P}/adjustments?period=2026-03-01`)).body[0].status).toBe('pending');
    expect((await decide(apr, adj.body.approvalId)).body.status).toBe('approved');
    expect((await as(po).post(`${P}/adjustments`, { employeeId: emps.w2, periodStart: '2026-03-15', kind: 'bonus', label: 'x y z', amount: 1 })).status).toBe(400);
    const adv = await as(po).post(`${P}/advances`, { employeeId: emps.w1, amount: 20000, installment: 5000, reason: 'Family emergency' });
    expect((await as(po).post(`${P}/advances`, { employeeId: emps.w1, amount: 1000, installment: 100, reason: 'second one' })).body.code).toBe('advance_already_open');
    expect((await as(po).post(`${P}/advances`, { employeeId: emps.w2, amount: 1000, installment: 2000, reason: 'bad installment' })).body.code).toBe('installment_too_large');
    expect((await decide(apr, adv.body.approvalId)).body.status).toBe('approved');
    expect((await as(po).get(`${P}/advances?employeeId=${emps.w1}`)).body[0]).toMatchObject({ status: 'active', remaining: '20000.00' });
  });
  it('step 5: calculates from contracts, attendance, adjustments and the approved rules (checked by hand)', async () => {
    const c = await as(po).post(`${P}/runs/${run}/calculate`);
    expect(c.status).toBe(200); expect(c.body.employees).toBe(3);
    const r = (await as(po).get(`${P}/runs/${run}`)).body;
    items = Object.fromEntries(r.items.map((i: any) => [i.full_name.replace('Emp ', ''), i]));
    // w1: base 60,000 + transport 3,000 = gross 63,000. Deductions: absence 1 day = 60,000/30 = 2,000; test contribution 10% = 6,300;
    //     test tax on (63,000 - 6,300) = 56,700 -> 26,700 x 20% = 5,340; advance recovery 5,000. Net = 63,000 - 18,640 = 44,360.
    expect(items.w1).toMatchObject({ base_salary: '60000.00', gross: '63000.00', deductions_total: '18640.00', net: '44360.00', employer_cost: '15750.00' });
    // w2: 45,000 + bonus 5,000 = 50,000. Contribution 5,000; tax on 45,000 = 15,000 x 20% = 3,000. Net 42,000.
    expect(items.w2).toMatchObject({ gross: '50000.00', deductions_total: '8000.00', net: '42000.00', employer_cost: '12500.00' });
    // w3 joined on the 16th: 16 of 31 days -> 31,000 x 16/31 = 16,000. Contribution 1,600; tax on 14,400 = 0. Net 14,400.
    expect(items.w3).toMatchObject({ base_salary: '16000.00', gross: '16000.00', net: '14400.00' });
    expect(r).toMatchObject({ status: 'calculated', total_gross: '129000.00', total_deductions: '28240.00', total_net: '100760.00', total_employer_cost: '32250.00' });
    const w1 = (await as(po).get(`${P}/runs/${run}/items/${items.w1.id}`)).body;
    expect(w1.lines.map((l: any) => [l.code, l.kind, l.amount])).toEqual([
      ['base_salary', 'earning', '60000.00'], ['transport', 'earning', '3000.00'], ['absence', 'deduction', '2000.00'],
      ['test_social', 'deduction', '6300.00'], ['test_tax', 'deduction', '5340.00'], ['test_employer', 'employer_cost', '15750.00'], ['advance_recovery', 'deduction', '5000.00']]);
    expect(w1.attendance).toMatchObject({ scheduledDays: 5, workedDays: 4, absentDays: 1, overtimeApprovedMinutes: 120 });
    const codes = r.warnings.map((w: any) => w.code).sort();
    expect(codes).toEqual(['no_schedule_absences_unknown', 'overtime_not_configured', 'prorated_calendar_days']); // visible, never silent
    expect(items.w1.net).toBe(w1.net);
  });
  it('overtime is paid only after the multiplier and hours divisor are configured (test values)', async () => {
    await as(ceo).post('/v1/approvals/none/decision', {}).catch(() => 0);
    await http().patch('/v1/settings/hr.overtime_multiplier').set('Authorization', `Bearer ${ceo}`).send({ value: 1.25, reason: 'test value only' });
    await http().patch('/v1/settings/hr.monthly_hours_divisor').set('Authorization', `Bearer ${ceo}`).send({ value: 200, reason: 'test value only' });
    await as(po).post(`${P}/runs/${run}/calculate`);
    const r = (await as(po).get(`${P}/runs/${run}`)).body; const w1 = r.items.find((i: any) => i.full_name === 'Emp w1');
    const lines = (await as(po).get(`${P}/runs/${run}/items/${w1.id}`)).body.lines;
    expect(lines.find((l: any) => l.code === 'overtime').amount).toBe('750.00');              // 60,000 / 200 x 2 h x 1.25
    expect(w1.gross).toBe('63750.00');
    expect(r.warnings.map((w: any) => w.code)).not.toContain('overtime_not_configured');
    await http().patch('/v1/settings/hr.overtime_multiplier').set('Authorization', `Bearer ${ceo}`).send({ value: 0, reason: 'back to unconfigured' });
    await as(po).post(`${P}/runs/${run}/calculate`);
    expect((await as(po).get(`${P}/runs/${run}`)).body.total_net).toBe('100760.00');
  });
  it('step 2: attendance must be verified first: open records and changes after calculation are caught', async () => {
    expect((await as(pr).post(`${P}/runs/${run}/review`)).body.code).toBe('attendance_not_verified');
    await t.db.query(`insert into attendance_records(employee_id,work_date,clock_in,method) values ($1,'2026-03-20','2026-03-20T07:00:00Z','device')`, [emps.w2]);
    expect((await as(po).post(`${P}/runs/${run}/verify-attendance`)).body.code).toBe('attendance_unresolved');
    await t.db.query(`delete from attendance_records where employee_id=$1 and work_date='2026-03-20'`, [emps.w2]);
    await t.db.query(`delete from attendance_records where employee_id=$1 and work_date='2026-03-06'`, [emps.w2]);
    expect((await as(po).post(`${P}/runs/${run}/verify-attendance`)).body.code).toBe('attendance_changed'); // w2 would now be absent
    await record(emps.w2, '2026-03-06');
    expect((await as(po).post(`${P}/runs/${run}/verify-attendance`)).body.attendanceVerified).toBe(true);
  });
  it('steps 3-4: review and validation are done by people who did not prepare it, and not by the same person', async () => {
    expect((await as(po).post(`${P}/runs/${run}/review`)).status).toBe(403);                      // no review permission
    expect((await as(ceo).post(`${P}/runs/${run}/review`)).body.status).toBe('reviewed');        // not a participant, holds the permission
    expect((await as(ceo).post(`${P}/runs/${run}/validate`)).body.code).toBe('separation_of_duties'); // reviewer cannot also validate
    expect((await as(fin).post(`${P}/runs/${run}/validate`)).body).toMatchObject({ status: 'validated' });
    await expect(t.db.query(`update payroll_items set net = net + 1 where run_id=$1`, [run])).rejects.toThrow(/sealed|net_consistent/);
    await expect(t.db.query(`delete from payroll_lines where item_id in (select id from payroll_items where run_id=$1)`, [run])).rejects.toThrow(/sealed/);
    expect((await as(po).post(`${P}/runs/${run}/calculate`)).body.code).toBe('run_locked');
  });
  it('step 5: management approves; anyone who worked on the run cannot', async () => {
    const approval = (await t.db.query('select approval_id from payroll_runs where id=$1', [run])).rows[0].approval_id;
    expect((await decide(ceo, approval)).body.code).toBe('separation_of_duties');                   // ceo reviewed it
    expect((await decide(fin, approval)).status).toBe(403);                                         // validator is the requester and lacks the permission anyway
    expect((await decide(apr, approval)).body.status).toBe('approved');
    expect((await as(po).get(`${P}/runs/${run}`)).body.status).toBe('approved');
  });
  it('step 6: payment is recorded by finance with a reference; payslips stay hidden until then', async () => {
    expect((await as(users.w1.tok).get('/v1/me/hr/payslips')).body).toEqual([]);
    const w1Item = (await as(po).get(`${P}/runs/${run}`)).body.items.find((i: any) => i.full_name === 'Emp w1').id;
    expect((await as(users.w1.tok).get(`/v1/me/hr/payslips/${w1Item}`)).status).toBe(404);       // approved but not paid: the slip is not released
    expect((await as(po).post(`${P}/runs/${run}/pay`, { method: 'bank_transfer', reference: 'BT-2026-03', paidOn: '2026-03-31' })).status).toBe(403);
    expect((await as(po).get(`${P}/runs/${run}/transfer-list`)).status).toBe(403);
    const list = (await as(fin).get(`${P}/runs/${run}/transfer-list`)).body;
    expect(list.map((x: any) => [x.employee_no.slice(0, 4), x.net]).sort()).toEqual([['EMP-', '14400.00'], ['EMP-', '42000.00'], ['EMP-', '44360.00']]);
    expect(list.every((x: any) => /^\d{12,}$/.test(x.bank_account))).toBe(true);
    expect((await t.db.query(`select 1 from audit_events where action='payroll.transfer_list.exported'`)).rowCount).toBe(1);
    expect((await as(fin).post(`${P}/runs/${run}/pay`, { method: 'bank_transfer', reference: 'BT-2026-03', paidOn: '2099-01-01' })).body.code).toBe('invalid_date');
    expect((await as(fin).post(`${P}/runs/${run}/pay`, { method: 'bank_transfer', reference: 'BT-2026-03', paidOn: '2026-03-31' })).body.status).toBe('paid');
    expect((await as(fin).post(`${P}/runs/${run}/pay`, { method: 'bank_transfer', reference: 'again', paidOn: '2026-03-31' })).body.code).toBe('run_not_approved');
    expect((await as(po).post(`${P}/runs/${run}/cancel`, { reason: 'trying to cancel a paid run' })).body.code).toBe('run_locked');
  });
  it('step 7: each employee sees their own payslip, localized notification, no employer cost, nobody else\'s', async () => {
    const mine = (await as(users.w1.tok).get('/v1/me/hr/payslips')).body; expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ net: '44360.00', period_start: '2026-03-01' }); expect(mine[0].payslip_no).toMatch(/^PS-202603-EMP-\d{5}$/);
    const slip = (await as(users.w1.tok).get(`/v1/me/hr/payslips/${mine[0].id}`)).body;
    expect(slip).toMatchObject({ gross: '63000.00', deductions_total: '18640.00', net: '44360.00', payment_method: 'bank_transfer' });
    expect(slip.lines.map((l: any) => l.kind)).not.toContain('employer_cost');
    expect((await as(users.w2.tok).get(`/v1/me/hr/payslips/${mine[0].id}`)).status).toBe(404);
    expect((await as(users.w1.tok).get('/v1/notifications')).body.find((n: any) => n.kind === 'payslip_available').text).toBe('كشف راتبك تاع 2026-03 واجد.');
    expect((await as(users.w1.tok).get(`${P}/runs`)).status).toBe(403);                              // employees never see payroll runs
  });
  it('the advance is repaid through payroll and tracked in an append-only ledger', async () => {
    expect((await as(po).get(`${P}/advances?employeeId=${emps.w1}`)).body[0]).toMatchObject({ remaining: '15000.00', status: 'active' });
    expect((await t.db.query('select amount::text from advance_repayments')).rows).toEqual([{ amount: '5000.00' }]);
    await expect(t.db.query('update advance_repayments set amount = 1')).rejects.toThrow(/append-only/);
    await expect(t.db.query('delete from payroll_runs')).rejects.toThrow(/never deleted/);
    await expect(t.db.query('update payroll_run_events set note = null')).rejects.toThrow(/append-only/);
  });
  it('the whole history of the run is recorded', async () => {
    const steps = (await as(ceo).get(`${P}/runs/${run}`)).body.events.map((e: any) => e.step);
    expect(steps).toEqual(expect.arrayContaining(['created', 'calculated', 'attendance_verified', 'reviewed', 'validated', 'approved', 'paid']));
    expect((await t.db.query(`select 1 from audit_events where action='payroll.run.viewed'`)).rowCount).toBeGreaterThan(0);
  });
});

describe('payroll controls', () => {
  it('compares with the previous month and flags large changes', async () => {
    const r = (await as(po).post(`${P}/runs`, { periodStart: '2026-04-01' })).body.id;
    await as(po).post(`${P}/runs/${r}/calculate`);
    const v = (await as(po).get(`${P}/runs/${r}/variance`)).body;
    const by = Object.fromEntries(v.employees.map((e: any) => [e.full_name, e]));
    expect(by['Emp w2']).toMatchObject({ previous_net: 42000, net: 38400, changePct: -8.6, flag: null });                 // bonus not repeated: within 20%
    expect(by['Emp w3']).toMatchObject({ previous_net: 14400, net: 27900, changePct: 93.8, flag: 'large_change' });       // full month vs half month
    expect(v.thresholdPct).toBe(20);
    expect((await as(po).post(`${P}/runs/${r}/cancel`, { reason: 'abc' })).status).toBe(400);
    expect((await as(po).post(`${P}/runs/${r}/cancel`, { reason: 'Recreating after correction' })).body.status).toBe('cancelled');
    expect((await as(po).post(`${P}/runs`, { periodStart: '2026-04-01' })).status).toBe(201);                       // the month is free again
  });
  it('the advance recovery is capped so that pay never goes negative, with a visible warning', async () => {
    const adv = (await as(po).get(`${P}/advances?employeeId=${emps.w1}`)).body[0];
    await t.db.query(`update employee_advances set installment = 90000, remaining = 90000, amount = 90000 where id=$1`, [adv.id]);
    const r = (await as(po).get(`${P}/runs`)).body.find((x: any) => x.period_start === '2026-04-01' && x.status === 'draft').id;
    const c = await as(po).post(`${P}/runs/${r}/calculate`);
    expect(c.body.warnings.map((w: any) => w.code)).toContain('advance_partial_recovery');
    const w1 = (await as(po).get(`${P}/runs/${r}`)).body.items.find((i: any) => i.full_name === 'Emp w1');
    expect(num(w1.net)).toBe(0);
    expect(w1.employee_id).toBe(emps.w1); // lets the screen put a name on per-employee warnings
  });
  it('a calculation that would produce negative pay fails as a whole and saves nothing', async () => {
    await activeEmployee('w4', { salary: 1000, items: [{ code: 'garnish', label: 'Court order deduction', kind: 'deduction', amount: 5000 }] });
    const r = (await as(po).post(`${P}/runs`, { periodStart: '2026-05-01' })).body.id;
    const c = await as(po).post(`${P}/runs/${r}/calculate`);
    expect(c.status).toBe(409); expect(c.body.code).toBe('payroll_calculation_failed');
    expect((await t.db.query('select count(*)::int as n from payroll_items where run_id=$1', [r])).rows[0].n).toBe(0);
  });
  it('a person who prepared a run cannot validate or pay it, even if their roles allow those steps', async () => {
    await t.db.query(`update employees set status='terminated', end_date='2026-05-31' where id=$1`, [emps.w4]); // w4 was only there to force a negative net
    const r = (await as(combo).post(`${P}/runs`, { periodStart: '2026-06-01' })).body.id;
    expect((await as(combo).post(`${P}/runs/${r}/calculate`)).status).toBe(200);
    expect((await as(combo).post(`${P}/runs/${r}/verify-attendance`)).status).toBe(200);
    expect((await as(combo).get(`${P}/runs`)).body.find((x: any) => x.id === r).attendance_verified_at).toBeTruthy(); // the list tells the screen whether review is possible
    expect((await as(ceo).post(`${P}/runs/${r}/review`)).body.status).toBe('reviewed');
    expect((await as(combo).post(`${P}/runs/${r}/validate`)).body.code).toBe('separation_of_duties');   // combo holds payroll.validate but prepared the run
    const v = await as(fin).post(`${P}/runs/${r}/validate`); expect(v.body.status).toBe('validated');
    expect((await decide(apr, v.body.approvalId)).body.status).toBe('approved');
    const pay = { method: 'bank_transfer', reference: 'BT-2026-06', paidOn: '2026-06-30' };
    expect((await as(combo).post(`${P}/runs/${r}/pay`, pay)).body.code).toBe('separation_of_duties');    // combo holds payroll.pay but prepared the run
    expect((await as(fin).post(`${P}/runs/${r}/pay`, pay)).body.status).toBe('paid');
  });
  it('management can reject a validated run: it returns to calculated with the review cleared', async () => {
    const r = (await as(po).post(`${P}/runs`, { periodStart: '2026-07-01' })).body.id;
    await as(po).post(`${P}/runs/${r}/calculate`); await as(po).post(`${P}/runs/${r}/verify-attendance`); await as(ceo).post(`${P}/runs/${r}/review`);
    const v = await as(fin).post(`${P}/runs/${r}/validate`);
    expect((await decide(apr, v.body.approvalId, 'rejected')).body.status).toBe('rejected');
    const row = (await t.db.query('select status, reviewed_by, validated_by, attendance_verified_by from payroll_runs where id=$1', [r])).rows[0];
    expect(row).toEqual({ status: 'calculated', reviewed_by: null, validated_by: null, attendance_verified_by: null });
    expect((await as(po).post(`${P}/runs/${r}/calculate`)).status).toBe(200);                              // can be corrected and run through again
  });
  it('payroll data needs permission: HR staff, auditors and outsiders cannot read runs', async () => {
    for (const tok of [hrm, hro, outsider]) expect((await as(tok).get(`${P}/runs`)).status).toBe(403);
    expect((await as(pr).get(`${P}/runs`)).status).toBe(200);
  });
});
