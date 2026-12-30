import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW, companyDay } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { RemindersService } from '../src/modules/workflow/reminders.service';

// Titles, scores and dates are test fixtures.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b), put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
const day = (n: number) => companyDay(n);
// the company works in Africa/Algiers, so "today" for overdue maths is that calendar day
const dayTz = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date(Date.now() + n * 86400000));
const G = '/v1/admin/governance/policies', R = '/v1/admin/risks', IA = '/v1/admin/internal-audit';
const U: Record<string, { id: string; tok: string }> = {};
const BODY = 'All staff must follow these rules at all times and report any breach to their manager.';

beforeAll(async () => {
  t = await setup();
  const mk = async (n: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, `${n}@test.dz`); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); U[n] = { id, tok: await login(`${n}@test.dz`) }; };
  await mk('pm', ['policy_manager']); await mk('pa', ['policy_approver']); await mk('pmpa', ['policy_manager', 'policy_approver']);
  await mk('rm', ['risk_manager']); await mk('ra', ['risk_acceptor']); await mk('rmra', ['risk_manager', 'risk_acceptor']);
  await mk('ia', ['internal_auditor']); await mk('ia2', ['internal_auditor']); await mk('aud', []); await mk('aud2', ['risk_acceptor']); await mk('none', []);
});
afterAll(async () => { await t.app.close(); });

describe('staff directory (name pickers)', () => {
  it('lists active colleagues by id and name only, to any staff account, and to no other kind of account', async () => {
    const r = await as(U.none.tok).get('/v1/staff/directory');
    expect(r.status).toBe(200); expect(r.body.map((x: any) => x.id)).toContain(U.pm.id); expect(Object.keys(r.body[0]).sort()).toEqual(['full_name', 'id']);
    await t.db.query(`update users set status='suspended' where id=$1`, [U.aud2.id]);
    expect((await as(U.none.tok).get('/v1/staff/directory')).body.map((x: any) => x.id)).not.toContain(U.aud2.id);
    await t.db.query(`update users set status='active' where id=$1`, [U.aud2.id]);
    const phone = '0557999001';
    await http().post('/v1/shop/register').send({ phone, fullName: 'Customer dir', password: 'secret-pass' });
    await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0] });
    const ctok = (await http().post('/v1/auth/login').send({ identifier: phone, password: 'secret-pass' })).body.accessToken as string;
    expect(ctok).toBeTruthy();
    expect((await as(ctok).get('/v1/staff/directory')).status).toBe(403);
  });
});

describe('policies', () => {
  let p: string;
  const staffCount = async () => Number((await t.db.query(`select count(*)::int as n from users where status='active' and user_type='staff'`)).rows[0].n);
  it('a policy is a draft; nobody can read or acknowledge it until published by someone other than its author', async () => {
    const c = await as(U.pmpa.tok).post(G, { title: 'Code of conduct', category: 'conduct', summary: 'First version', body: BODY }); expect(c.status).toBe(201); p = c.body.id;
    expect((await as(U.pm.tok).post(G, { title: 'Code of conduct', category: 'conduct', summary: 'Duplicate', body: BODY })).body.code).toBe('policy_exists');
    expect((await as(U.aud.tok).get(`${G}/${p}/read`)).status).toBe(404);
    expect((await as(U.aud.tok).post(`${G}/${p}/acknowledge`)).body.code).toBe('policy_not_published');
    expect((await as(U.none.tok).post(G, { title: 'Nope', category: 'hr', summary: 'Not allowed', body: BODY })).status).toBe(403);
    const s = await as(U.pm.tok).post(`${G}/${p}/submit`); expect(s.body.status).toBe('pending_approval');
    expect((await decide(U.pmpa.tok, s.body.approvalId)).body.code).toBe('separation_of_duties');     // author cannot publish, even when someone else submitted
    expect((await decide(U.pm.tok, s.body.approvalId)).status).toBe(403);
    expect((await decide(U.pa.tok, s.body.approvalId)).body.status).toBe('approved');
    expect((await as(U.aud.tok).get(`${G}/${p}/read`)).body).toMatchObject({ version_no: 1, title: 'Code of conduct', acknowledgedAt: null });
  });
  it('acknowledgment is once per person per version, permanent, and visible in coverage and pending lists', async () => {
    expect((await as(U.aud.tok).get(`${G}/pending-for-me`)).body.map((x: any) => x.id)).toContain(p);
    expect((await as(U.aud.tok).post(`${G}/${p}/acknowledge`)).body.version).toBe(1);
    expect((await as(U.aud.tok).post(`${G}/${p}/acknowledge`)).body.code).toBe('already_acknowledged');
    expect((await as(U.aud.tok).get(`${G}/pending-for-me`)).body.map((x: any) => x.id)).not.toContain(p);
    const cov = (await as(U.pm.tok).get(`${G}/${p}/coverage`)).body; const n = await staffCount();
    expect(cov).toMatchObject({ version: 1, required: n, acknowledged: 1 }); expect(cov.missing.length).toBe(n - 1); expect(cov.missing.map((m: any) => m.id)).not.toContain(U.aud.id);
    expect((await as(U.aud.tok).get(`${G}/${p}/coverage`)).status).toBe(403);
    await expect(t.db.query('delete from policy_acknowledgments where user_id=$1', [U.aud.id])).rejects.toThrow();
    await expect(t.db.query(`update policy_acknowledgments set user_id=$1 where user_id=$2`, [U.none.id, U.aud.id])).rejects.toThrow();
  });
  it('a new version stays a draft while the old one remains in force; its wording freezes on submit; publishing it asks everyone again', async () => {
    expect((await as(U.pm.tok).post(`${G}/${p}/versions`, { summary: 'Second', body: BODY + ' Updated.' })).body.version).toBe(2);
    expect((await as(U.pm.tok).post(`${G}/${p}/versions`, { summary: 'Third', body: BODY })).body.code).toBe('policy_version_open');
    expect((await as(U.aud.tok).get(`${G}/${p}/read`)).body.version_no).toBe(1);
    expect((await as(U.pm.tok).post(`${G}/${p}/draft`, { body: BODY + ' Updated twice.' })).status).toBe(200);
    const s = await as(U.pm.tok).post(`${G}/${p}/submit`);
    await expect(t.db.query(`update policy_versions set body='tampered text that is long enough' where policy_id=$1 and version_no=2`, [p])).rejects.toThrow(/frozen/);
    expect((await as(U.pm.tok).post(`${G}/${p}/draft`, { body: 'x'.repeat(30) })).body.code).toBe('no_draft_version');
    expect((await decide(U.pa.tok, s.body.approvalId)).body.status).toBe('approved');
    expect((await as(U.aud.tok).get(`${G}/${p}/read`)).body).toMatchObject({ version_no: 2, acknowledgedAt: null });
    expect((await as(U.aud.tok).get(`${G}/pending-for-me`)).body.map((x: any) => x.id)).toContain(p);
    const g = (await as(U.pm.tok).get(`${G}/${p}`)).body; expect(g.versions.map((v: any) => [v.version_no, v.status])).toEqual([[1, 'superseded'], [2, 'published']]);
    expect(Number((await t.db.query('select count(*)::int as n from policy_acknowledgments where policy_id=$1 and version_no=1', [p])).rows[0].n)).toBe(1); // proof for v1 stays
    await expect(t.db.query(`delete from policy_versions where policy_id=$1 and version_no=1`, [p])).rejects.toThrow();
  });
  it('a rejected version is kept as rejected and the next draft gets a new number; non-mandatory policies are not chased', async () => {
    await as(U.pm.tok).post(`${G}/${p}/versions`, { summary: 'Third', body: BODY + ' Third.' });
    const s = await as(U.pm.tok).post(`${G}/${p}/submit`); expect((await decide(U.pa.tok, s.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await as(U.pm.tok).post(`${G}/${p}/versions`, { summary: 'Fourth', body: BODY + ' Fourth.' })).body.version).toBe(4);
    const opt = await as(U.pm.tok).post(G, { title: 'Optional reading', category: 'other', mandatory: false, summary: 'Nice to know', body: BODY }); const s2 = await as(U.pm.tok).post(`${G}/${opt.body.id}/submit`); await decide(U.pa.tok, s2.body.approvalId);
    expect((await as(U.aud2.tok).get(`${G}/pending-for-me`)).body.map((x: any) => x.id)).not.toContain(opt.body.id);
    expect((await as(U.aud2.tok).get(G)).body.map((x: any) => x.id)).toContain(opt.body.id);
  });
});

describe('policy audience by department', () => {
  let p: string, kitchen: string, office: string;
  const pending = async (who: string) => (await as(U[who].tok).get(`${G}/pending-for-me`)).body.map((x: any) => x.id);
  const employee = async (userId: string, dep: string, status = 'active') => t.db.query(`insert into employees(company_id,employee_no,user_id,full_name,hire_date,department_id,status) values ($1,$2,$3,'x','2025-01-01',$4,$5)`, [t.boot.companyId, `E-${userId.slice(0, 8)}`, userId, dep, status]);
  beforeAll(async () => {
    kitchen = (await t.db.query(`insert into departments(company_id,name) values ($1,'Kitchen') returning id`, [t.boot.companyId])).rows[0].id;
    office = (await t.db.query(`insert into departments(company_id,name) values ($1,'Office') returning id`, [t.boot.companyId])).rows[0].id;
    await employee(U.aud.id, kitchen); await employee(U.aud2.id, office); await employee(U.ia2.id, kitchen, 'terminated');   // "none" has no employee record
    const c = await as(U.pm.tok).post(G, { title: 'Kitchen hygiene', category: 'safety', summary: 'Hands and surfaces', body: BODY }); p = c.body.id;
    await decide(U.pa.tok, (await as(U.pm.tok).post(`${G}/${p}/submit`)).body.approvalId);
  });
  it('with no department named, everyone is asked (as before)', async () => {
    expect(await pending('aud')).toContain(p); expect(await pending('aud2')).toContain(p); expect(await pending('none')).toContain(p);
    const g = (await as(U.pm.tok).get(`${G}/${p}`)).body; expect(g.audience).toEqual([]); expect(g.departments.map((d: any) => d.name)).toEqual(['Kitchen', 'Office']);
  });
  it('naming a department asks only its current staff; coverage counts only them; reminders reach only them', async () => {
    expect((await as(U.pm.tok).put(`${G}/${p}/audience`, { departmentIds: [kitchen], reason: 'Only the kitchen handles food' })).body).toMatchObject({ everyone: false });
    expect(await pending('aud')).toContain(p); expect(await pending('aud2')).not.toContain(p); expect(await pending('none')).not.toContain(p); expect(await pending('ia2')).not.toContain(p);   // terminated
    const cov = (await as(U.pm.tok).get(`${G}/${p}/coverage`)).body;
    expect(cov).toMatchObject({ required: 1, acknowledged: 0, audience: [{ id: kitchen, name: 'Kitchen' }] }); expect(cov.missing.map((m: any) => m.id)).toEqual([U.aud.id]);
    await t.get(RemindersService).policyAcknowledgmentsFor(t.boot.companyId);
    const told = (await t.db.query(`select user_id from notifications where kind='policy_ack_reminder' and params->>'title'='Kitchen hygiene'`)).rows.map((r: any) => r.user_id);
    expect(told).toEqual([U.aud.id]);
    const log = (await t.db.query(`select before, after, reason from audit_events where action='policy.audience_changed' and entity_id=$1`, [p])).rows;
    expect(log).toEqual([{ before: { departments: [] }, after: { departments: [kitchen] }, reason: 'Only the kitchen handles food' }]);
  });
  it('only a policy manager may change it, only to departments of the company; an empty list means everyone again', async () => {
    expect((await as(U.aud.tok).put(`${G}/${p}/audience`, { departmentIds: [], reason: 'trying it' })).status).toBe(403);
    expect((await as(U.pm.tok).put(`${G}/${p}/audience`, { departmentIds: ['00000000-0000-4000-8000-000000000009'], reason: 'unknown one' })).body.code).toBe('department_invalid');
    expect((await as(U.pm.tok).put(`${G}/${p}/audience`, { departmentIds: [kitchen], reason: 'x' })).status).toBe(400);   // a reason is required
    expect((await as(U.pm.tok).put(`${G}/${p}/audience`, { departmentIds: [], reason: 'Back to everyone' })).body.everyone).toBe(true);
    expect(await pending('aud2')).toContain(p);
  });
});

describe('risks', () => {
  let r: string;
  it('score is likelihood x impact; every assessment is kept; the heat map and high list trace back to risk numbers', async () => {
    const c = await as(U.rm.tok).post(R, { title: 'Payment fraud', category: 'financial', likelihood: 4, impact: 5 }); expect(c.body.score).toBe(20); r = c.body.id;
    expect((await as(U.rm.tok).post(R, { title: 'Bad', category: 'financial', likelihood: 6, impact: 1 })).status).toBe(400);
    expect((await as(U.none.tok).post(R, { title: 'No rights', category: 'other', likelihood: 1, impact: 1 })).status).toBe(403);
    await as(U.rm.tok).post(R, { title: 'Minor delay', category: 'operational', likelihood: 2, impact: 2 });
    const high = (await as(U.rm.tok).get(`${R}?high=true`)).body; expect(high.map((x: any) => x.id)).toEqual([r]);
    const cell = (await as(U.rm.tok).get(`${R}/heatmap`)).body.cells.find((x: any) => x.likelihood === 4 && x.impact === 5); expect(cell.n).toBe(1); expect(cell.risks[0]).toMatch(/^RK-/);
    expect((await as(U.rm.tok).post(`${R}/${r}/reassess`, { likelihood: 3, impact: 5, note: 'New controls in place' })).body.score).toBe(15);
    const g = (await as(U.rm.tok).get(`${R}/${r}`)).body; expect(g.reviews.map((x: any) => [x.likelihood, x.impact])).toEqual([[4, 5], [3, 5]]);
    await expect(t.db.query(`update risk_reviews set note='x' where risk_id=$1`, [r])).rejects.toThrow();
  });
  it('accepting a risk is decided by someone other than its owner; it lapses if the risk gets worse', async () => {
    const own = (await as(U.rmra.tok).post(R, { title: 'Supplier failure', category: 'operational', likelihood: 3, impact: 3 })).body.id;
    const a = await as(U.rm.tok).post(`${R}/${own}/accept`, { reason: 'Cost of control exceeds the loss' });
    expect((await as(U.rm.tok).post(`${R}/${own}/accept`, { reason: 'again please' })).body.code).toBe('acceptance_pending');
    expect((await decide(U.rmra.tok, a.body.approvalId)).body.code).toBe('separation_of_duties');      // the owner cannot accept their own risk
    expect((await decide(U.rm.tok, a.body.approvalId)).status).toBe(403);
    expect((await decide(U.ra.tok, a.body.approvalId)).body.status).toBe('approved');
    expect((await as(U.rm.tok).get(`${R}/${own}`)).body).toMatchObject({ status: 'accepted', accepted_by: U.ra.id });
    expect((await as(U.rm.tok).post(`${R}/${own}/reassess`, { likelihood: 2, impact: 3, note: 'Lower now after review' })).body).toMatchObject({ status: 'accepted', acceptanceLapsed: false });
    expect((await as(U.rm.tok).post(`${R}/${own}/reassess`, { likelihood: 4, impact: 4, note: 'Worse after incident' })).body).toMatchObject({ status: 'open', acceptanceLapsed: true });
    expect((await as(U.rm.tok).get(`${R}/${own}`)).body.accepted_by).toBe(null);
  });
  it('treatments: assigned with a notice, completed by their owner only, overdue ones listed, and a risk cannot close with one open', async () => {
    const tr = await as(U.rm.tok).post(`${R}/${r}/treatments`, { action: 'Add a second approval step', ownerId: U.aud.id, dueOn: dayTz(-2) }); expect(tr.status).toBe(201);
    expect((await t.db.query(`select kind from notifications where user_id=$1 and kind='risk_treatment_assigned'`, [U.aud.id])).rowCount).toBe(1);
    expect((await as(U.rm.tok).get(`${R}/overdue-treatments`)).body[0]).toMatchObject({ id: tr.body.id, days_late: 2 });
    expect((await as(U.rm.tok).post(`${R}/${r}/close`, { reason: 'Controls are working now' })).body.code).toBe('treatments_open');
    expect((await as(U.none.tok).post(`${R}/treatments/${tr.body.id}/complete`, { note: 'Done by me' })).status).toBe(403);
    expect((await as(U.aud.tok).post(`${R}/treatments/${tr.body.id}/complete`, { note: 'Second approval live' })).body.status).toBe('done');
    expect((await as(U.aud.tok).post(`${R}/treatments/${tr.body.id}/complete`, { note: 'Again please' })).body.code).toBe('treatment_done');
    expect((await as(U.rm.tok).get(`${R}/overdue-treatments`)).body).toEqual([]);
    expect((await as(U.rm.tok).post(`${R}/${r}/close`, { reason: 'ok' })).status).toBe(400);
    expect((await as(U.rm.tok).post(`${R}/${r}/close`, { reason: 'Controls are working now' })).body.status).toBe('closed');
    expect((await as(U.rm.tok).post(`${R}/${r}/reassess`, { likelihood: 1, impact: 1, note: 'After closing' })).body.code).toBe('risk_closed');
  });
});

describe('internal audit', () => {
  let eng: string, f1: string, act: string;
  const raise = (o: object = {}) => as(U.ia.tok).post(`${IA}/engagements/${eng}/findings`, { title: 'Cash counts not signed', description: 'Three till counts had no second signature.', severity: 'medium', auditeeId: U.aud.id, ...o });
  it('an engagement moves planned -> fieldwork -> reporting -> closed; findings only during fieldwork or reporting; an auditor is not their own auditee', async () => {
    eng = (await as(U.ia.tok).post(`${IA}/engagements`, { title: 'Cash handling review', scope: 'All tills, last quarter', plannedStart: day(0), plannedEnd: day(30) })).body.id;
    expect((await as(U.none.tok).post(`${IA}/engagements`, { title: 'No rights', scope: 'Everything', plannedStart: day(0), plannedEnd: day(1) })).status).toBe(403);
    expect((await raise()).body.code).toBe('engagement_not_active');
    await as(U.ia.tok).post(`${IA}/engagements/${eng}/advance`);
    expect((await raise({ auditeeId: U.ia.id })).body.code).toBe('separation_of_duties');
    expect((await raise({ severity: 'catastrophic' })).status).toBe(400);
    const f = await raise(); expect(f.status).toBe(201); expect(f.body.ref).toMatch(/^IA-\d{4}-1$/); f1 = f.body.id;
    expect((await t.db.query(`select kind from notifications where user_id=$1 and kind='ia_finding_raised'`, [U.aud.id])).rowCount).toBe(1);
  });
  it('only the auditee responds; wording and severity are frozen by the database and findings cannot be deleted', async () => {
    expect((await as(U.ia2.tok).post(`${IA}/findings/${f1}/respond`, { response: 'We will fix it soon.' })).body.code).toBe('not_the_auditee');
    expect((await as(U.aud.tok).post(`${IA}/findings/${f1}/respond`, { response: 'We will add a second signature.' })).status).toBe(200);
    await expect(t.db.query(`update ia_findings set severity='low' where id=$1`, [f1])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`update ia_findings set description='softer wording of the same thing' where id=$1`, [f1])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`delete from ia_findings where id=$1`, [f1])).rejects.toThrow();
  });
  it('corrective actions: not owned by the finding\'s auditor, completed by their owner, verified by someone else, sent back if evidence is weak', async () => {
    expect((await as(U.ia.tok).post(`${IA}/findings/${f1}/actions`, { action: 'Sign every till count', ownerId: U.ia.id, dueOn: day(-1) })).body.code).toBe('separation_of_duties');
    const a = await as(U.ia.tok).post(`${IA}/findings/${f1}/actions`, { action: 'Sign every till count', ownerId: U.ia2.id, dueOn: day(-1) }); expect(a.status).toBe(201); act = a.body.id;
    expect((await as(U.ia.tok).get(`${IA}/overdue-actions`)).body.map((x: any) => x.id)).toContain(act);
    const mine = (await as(U.ia2.tok).get(`${IA}/mine`)).body; expect(mine.actions.map((x: any) => x.id)).toContain(act); expect(mine.findings).toHaveLength(0); // the action owner sees it in their own list
    expect((await as(U.aud.tok).get(`${IA}/mine`)).body.findings.map((x: any) => x.id)).toContain(f1);
    expect((await as(U.none.tok).get(`${IA}/mine`)).body).toEqual({ findings: [], actions: [] });
    expect((await as(U.ia.tok).post(`${IA}/findings/${f1}/close`)).body.code).toBe('actions_not_verified');
    expect((await as(U.ia.tok).post(`${IA}/actions/${act}/verify`, { accept: true, note: 'Looks fine to me' })).body.code).toBe('action_not_done');
    expect((await as(U.aud.tok).post(`${IA}/actions/${act}/complete`, { note: 'Not my action' })).body.code).toBe('not_the_action_owner');
    expect((await as(U.ia2.tok).post(`${IA}/actions/${act}/complete`, { note: 'Signing started' })).body.status).toBe('done');
    expect((await as(U.ia2.tok).post(`${IA}/actions/${act}/verify`, { accept: true, note: 'Verified myself' })).body.code).toBe('separation_of_duties');
    expect((await as(U.ia.tok).post(`${IA}/actions/${act}/verify`, { accept: false, note: 'No signed sheets shown' })).body.status).toBe('reopened');
    expect((await t.db.query(`select kind from notifications where user_id=$1 and kind='ia_action_reopened'`, [U.ia2.id])).rowCount).toBe(1);
    await as(U.ia2.tok).post(`${IA}/actions/${act}/complete`, { note: 'Signed sheets for 10 counts' });
    expect((await as(U.ia.tok).post(`${IA}/actions/${act}/verify`, { accept: true, note: 'Sheets checked' })).body.status).toBe('verified');
    expect((await as(U.ia.tok).get(`${IA}/overdue-actions`)).body.map((x: any) => x.id)).not.toContain(act);
  });
  it('closing a finding needs every action verified and a closer who is not the owner of one of them', async () => {
    expect((await as(U.ia2.tok).post(`${IA}/findings/${f1}/close`)).body.code).toBe('separation_of_duties');
    expect((await as(U.ia.tok).post(`${IA}/findings/${f1}/close`)).body.status).toBe('closed');
    expect((await as(U.ia.tok).post(`${IA}/findings/${f1}/close`)).body.code).toBe('finding_not_open');
    expect((await as(U.ia.tok).post(`${IA}/findings/${f1}/actions`, { action: 'Too late for this', ownerId: U.ia2.id, dueOn: day(5) })).body.code).toBe('finding_not_open');
  });
  it('management can accept a finding, but not the auditee; the engagement closes only when no finding is open', async () => {
    const f2 = (await raise({ title: 'Old tills unused', description: 'Two tills are never used and not locked.', auditeeId: U.aud2.id })).body.id;
    expect((await as(U.ia.tok).post(`${IA}/engagements/${eng}/advance`)).body.status).toBe('reporting');
    expect((await as(U.ia.tok).post(`${IA}/engagements/${eng}/advance`)).body.code).toBe('findings_open');
    const a = await as(U.ia.tok).post(`${IA}/findings/${f2}/accept`, { reason: 'Low value, retiring the tills next year' });
    expect((await as(U.ia.tok).post(`${IA}/findings/${f2}/accept`, { reason: 'twice please' })).body.code).toBe('acceptance_pending');
    expect((await decide(U.aud2.tok, a.body.approvalId)).body.code).toBe('separation_of_duties');
    expect((await decide(U.ra.tok, a.body.approvalId)).body.status).toBe('approved');
    expect((await as(U.ia.tok).get(`${IA}/engagements/${eng}`)).body.findings.map((x: any) => x.status)).toEqual(['closed', 'accepted']);
    expect((await as(U.ia.tok).post(`${IA}/engagements/${eng}/advance`)).body.status).toBe('closed');
    expect((await raise()).body.code).toBe('engagement_not_active');
    expect((await as(U.ia.tok).post(`${IA}/engagements/${eng}/advance`)).body.code).toBe('engagement_closed');
    expect((await as(U.none.tok).get(`${IA}/engagements`)).status).toBe(403);
  });
  it('every governance, risk and audit action is audited', async () => {
    for (const a of ['policy.created', 'policy.acknowledged', 'risk.created', 'risk.reassessed', 'risk.acceptance_lapsed', 'risk.treatment_done', 'risk.closed', 'ia.engagement_created', 'ia.finding_raised', 'ia.action_verified', 'ia.action_reopened', 'ia.finding_closed'])
      expect(Number((await t.db.query('select count(*)::int as n from audit_events where action=$1', [a])).rows[0].n), a).toBeGreaterThan(0);
  });
});
