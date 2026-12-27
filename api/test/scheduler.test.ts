import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { JobsService } from '../src/modules/workflow/jobs.service';

let t: Awaited<ReturnType<typeof setup>>;
let jobs: JobsService;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const W = '/v1/admin/workflow';
const U: Record<string, { id: string; tok: string }> = {};
const NOW = new Date('2030-01-15T05:00:00Z');      // 06:00 in Algiers (UTC+1)
const cid = () => t.boot.companyId;
const job = async (key: string) => (await t.db.query('select * from scheduled_jobs where company_id=$1 and key=$2', [cid(), key])).rows[0];
const runs = async (key: string) => (await t.db.query('select * from job_runs where company_id=$1 and job_key=$2 order by id', [cid(), key])).rows;

beforeAll(async () => {
  t = await setup(); jobs = t.get(JobsService);
  const mk = async (n: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, `${n}@test.dz`); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); U[n] = { id, tok: await login(`${n}@test.dz`) }; };
  await mk('sched', ['scheduler_admin']); await mk('schedfin', ['scheduler_admin', 'finance_manager']); await mk('owner', []); await mk('none', []);
  await jobs.ensureAllCompanies(NOW);
});
afterAll(async () => { await t.app.close(); });

describe('defaults', () => {
  it('reminder jobs start on, at 08:00 company time; the job that changes the books starts off', async () => {
    const c = await job('contract_expiry_check'); expect(c).toMatchObject({ enabled: true, schedule_kind: 'daily', daily_at: '08:00' });
    expect(new Date(c.next_run_at).toISOString()).toBe('2030-01-15T07:00:00.000Z');          // 08:00 in Algiers
    const o = await job('finance_outbox_process'); expect(o).toMatchObject({ enabled: false, next_run_at: null });
    const list = (await as(U.sched.tok).get(`${W}/jobs`)).body; expect(list.map((x: any) => x.key)).toEqual(['compliance_due_check', 'contract_expiry_check', 'finance_outbox_process', 'it_ticket_deadline_check', 'loyalty_award', 'policy_ack_reminder', 'vehicle_document_check']);
    expect(list.find((x: any) => x.key === 'finance_outbox_process').requiresPermission).toBe('accounting.post');
    expect((await as(U.none.tok).get(`${W}/jobs`)).status).toBe(403);
  });
  it('ensuring jobs again never overwrites what an administrator chose', async () => {
    await as(U.sched.tok).post(`${W}/jobs/compliance_due_check/config`, { dailyAt: '09:30' });
    await jobs.ensureAllCompanies(NOW); expect((await job('compliance_due_check')).daily_at).toBe('09:30');
    await as(U.sched.tok).post(`${W}/jobs/compliance_due_check/config`, { dailyAt: '08:00' });
  });
});

describe('running', () => {
  it('runs due jobs once, does real work (reminders reach the owner), records the run, and schedules the next day', async () => {
    await t.db.query(`insert into legal_contracts(company_id,contract_no,title,kind,counterparty,owner_id,start_date,end_date,status,created_by) values ($1,'CT-T1','Lease','lease','Landlord',$2,current_date - 100,current_date + 5,'active',$2)`, [cid(), U.owner.id]);
    await t.db.query(`update scheduled_jobs set next_run_at=$2 where company_id=$1 and key in ('contract_expiry_check','compliance_due_check')`, [cid(), new Date('2030-01-15T07:00:00Z')]);
    const at = new Date('2030-01-15T07:30:00Z');
    const r = await jobs.runDue(at); expect(r.map(x => x.key).sort()).toEqual(['compliance_due_check', 'contract_expiry_check', 'it_ticket_deadline_check', 'loyalty_award', 'vehicle_document_check']); expect(r.every(x => x.status === 'ok')).toBe(true);
    expect((await runs('contract_expiry_check'))[0]).toMatchObject({ status: 'ok', trigger: 'schedule' }); expect((await runs('contract_expiry_check'))[0].result).toEqual({ notified: 1 });
    expect((await t.db.query(`select 1 from notifications where user_id=$1 and kind='contract_expiring'`, [U.owner.id])).rowCount).toBe(1);
    expect(new Date((await job('contract_expiry_check')).next_run_at).toISOString()).toBe('2030-01-16T07:00:00.000Z');
    expect(await jobs.runDue(at)).toEqual([]);                                                       // nothing is due again at the same moment
    expect((await runs('contract_expiry_check')).length).toBe(1);
    expect((await jobs.runDue(new Date('2030-01-16T07:05:00Z'))).map(x => x.key)).toContain('contract_expiry_check');   // next day runs again
    expect((await runs('contract_expiry_check')).length).toBe(2);
    await expect(t.db.query(`update job_runs set status='ok'`)).rejects.toThrow(); await expect(t.db.query(`delete from job_runs`)).rejects.toThrow();
  });
  it('two runners at the same moment do the work once (lease); a held lease is respected until it expires', async () => {
    jobs.register({ key: 'test_counter', title: 'Counter', description: 'test', defaultEnabled: true, schedule: { kind: 'interval', minutes: 5 }, run: async () => { await new Promise(r => setTimeout(r, 30)); return { ran: true }; } });
    await jobs.ensureJobs(cid(), NOW); await t.db.query(`update scheduled_jobs set next_run_at=$2 where company_id=$1 and key='test_counter'`, [cid(), NOW]);
    await Promise.all([jobs.runDue(NOW), jobs.runDue(NOW)]);
    expect((await runs('test_counter')).length).toBe(1);
    await t.db.query(`update scheduled_jobs set next_run_at=$2, locked_until=$3 where company_id=$1 and key='test_counter'`, [cid(), NOW, new Date(NOW.getTime() + 60000)]);
    expect((await jobs.runDue(NOW)).filter(x => x.key === 'test_counter')).toEqual([]);              // someone else holds it
    expect((await jobs.runDue(new Date(NOW.getTime() + 120000))).filter(x => x.key === 'test_counter').length).toBe(1);   // lease expired
  });
  it('a failing job is recorded, does not stop the others, and tells the managers once', async () => {
    jobs.register({ key: 'test_failing', title: 'Always fails', description: 'test', defaultEnabled: true, schedule: { kind: 'interval', minutes: 5 }, run: async () => { throw new Error('boom: remote service down'); } });
    await jobs.ensureJobs(cid(), NOW);
    const at = new Date('2031-03-01T10:00:00Z');
    await t.db.query(`update scheduled_jobs set next_run_at=$2, locked_until=null where company_id=$1 and key in ('test_failing','test_counter')`, [cid(), at]);
    const r = await jobs.runDue(at); expect(r.find(x => x.key === 'test_failing')?.status).toBe('error'); expect(r.find(x => x.key === 'test_counter')?.status).toBe('ok');
    expect((await job('test_failing'))).toMatchObject({ last_status: 'error', consecutive_failures: 1 });
    expect((await runs('test_failing'))[0]).toMatchObject({ status: 'error', error: 'boom: remote service down' });
    const note = () => t.db.query(`select 1 from notifications where user_id=$1 and kind='job_failed'`, [U.sched.id]);
    expect((await note()).rowCount).toBe(1);
    const later = new Date(at.getTime() + 6 * 60000); await jobs.runDue(later);
    expect((await job('test_failing')).consecutive_failures).toBe(2); expect((await note()).rowCount).toBe(1);   // not again
    expect(new Date((await job('test_failing')).next_run_at).getTime()).toBe(later.getTime() + 5 * 60000);   // the retry (10 min) would be later than the normal 5-minute run, so the normal run wins
    expect((await t.db.query(`select 1 from notifications where user_id=$1 and kind='job_failed'`, [U.none.id])).rowCount).toBe(0);
    await t.db.query(`update scheduled_jobs set enabled=false where company_id=$1 and key in ('test_failing','test_counter')`, [cid()]);
  });
});

describe('management', () => {
  it('schedules are validated; changes are audited; disabling clears the next run and enabling sets it', async () => {
    const cfg = (b: object) => as(U.sched.tok).post(`${W}/jobs/contract_expiry_check/config`, b);
    expect((await cfg({ intervalMinutes: 3 })).status).toBe(400); expect((await cfg({ dailyAt: '25:00' })).status).toBe(400);
    expect((await cfg({ intervalMinutes: 30, dailyAt: '08:00' })).body.code).toBe('one_schedule_only');
    expect((await as(U.none.tok).post(`${W}/jobs/contract_expiry_check/config`, { enabled: false })).status).toBe(403);
    expect((await as(U.sched.tok).post(`${W}/jobs/nope/config`, { enabled: false })).body.code).toBe('job_not_found');
    expect((await cfg({ enabled: false })).body.nextRunAt).toBe(null); expect((await job('contract_expiry_check')).next_run_at).toBe(null);
    const on = await cfg({ enabled: true, intervalMinutes: 60 }); expect(on.body.schedule).toEqual({ everyMinutes: 60 }); expect(on.body.nextRunAt).not.toBe(null);
    expect(Number((await t.db.query(`select count(*)::int as n from audit_events where action='job.configured'`)).rows[0].n)).toBeGreaterThanOrEqual(4);
    await cfg({ dailyAt: '08:00', enabled: true });
  });
  it('a job that changes the books needs the accounting permission too, and then runs with no person attached', async () => {
    expect((await as(U.sched.tok).post(`${W}/jobs/finance_outbox_process/config`, { enabled: true })).status).toBe(403);
    expect((await as(U.sched.tok).post(`${W}/jobs/finance_outbox_process/run`)).status).toBe(403);
    expect((await job('finance_outbox_process')).enabled).toBe(false);
    expect((await as(U.schedfin.tok).post(`${W}/jobs/finance_outbox_process/config`, { enabled: true, intervalMinutes: 5 })).body.enabled).toBe(true);
    await t.db.query(`insert into finance_outbox(company_id,type,ref_id,payload) values ($1,'not_a_real_event','x1','{}')`, [cid()]);
    const at = new Date(Date.now() + 10 * 60000); const r = await jobs.runDue(at); expect(r.find(x => x.key === 'finance_outbox_process')?.status).toBe('ok');
    expect((await runs('finance_outbox_process')).at(-1)!.result).toEqual({ posted: 0, blocked: 1 });
    expect((await t.db.query(`select status, blocked_reason from finance_outbox where ref_id='x1'`)).rows[0]).toMatchObject({ status: 'blocked', blocked_reason: 'unknown_event_type' });
  });
  it('running a job by hand records who ran it, leaves the schedule alone, and refuses while it is already running', async () => {
    const before = (await job('compliance_due_check')).next_run_at;
    const r = await as(U.sched.tok).post(`${W}/jobs/compliance_due_check/run`); expect(r.body).toMatchObject({ status: 'ok' });
    expect((await runs('compliance_due_check')).at(-1)).toMatchObject({ trigger: 'manual', run_by: U.sched.id });
    expect((await job('compliance_due_check')).next_run_at).toEqual(before);
    await t.db.query(`update scheduled_jobs set locked_until = now() + interval '5 minutes' where company_id=$1 and key='compliance_due_check'`, [cid()]);
    expect((await as(U.sched.tok).post(`${W}/jobs/compliance_due_check/run`)).body.code).toBe('job_running');
    const history = (await as(U.sched.tok).get(`${W}/runs?job=compliance_due_check`)).body; expect(history.length).toBeGreaterThanOrEqual(2);
    expect((await as(U.none.tok).get(`${W}/runs`)).status).toBe(403);
  });
});

describe('retries with back-off', () => {
  it('a failed daily job is tried again after 5, 10, 20 ... minutes (at most 6 hours), not only the next day; success returns to the schedule', async () => {
    const { retryDelayMs } = await import('../src/modules/workflow/jobs.service');
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([5, 10, 20, 40].map(m => m * 60000)); expect(retryDelayMs(20)).toBe(6 * 3600000);
    let fail = true;
    jobs.register({ key: 'test_daily_flaky', title: 'Flaky', description: 'test', defaultEnabled: true, schedule: { kind: 'daily', at: '08:00' }, run: async () => { if (fail) throw new Error('down'); return { ok: true }; } });
    await jobs.ensureJobs(cid(), NOW);
    const at = new Date('2031-05-01T07:00:00Z');   // 08:00 in Algiers
    await t.db.query(`update scheduled_jobs set next_run_at=$2, locked_until=null where company_id=$1 and key='test_daily_flaky'`, [cid(), at]);
    await jobs.runDue(at); expect(new Date((await job('test_daily_flaky')).next_run_at).toISOString()).toBe('2031-05-01T07:05:00.000Z');
    await jobs.runDue(new Date('2031-05-01T07:05:00Z')); expect(new Date((await job('test_daily_flaky')).next_run_at).toISOString()).toBe('2031-05-01T07:15:00.000Z');
    fail = false;
    await jobs.runDue(new Date('2031-05-01T07:15:00Z'));
    expect(await job('test_daily_flaky')).toMatchObject({ last_status: 'ok', consecutive_failures: 0 });
    expect(new Date((await job('test_daily_flaky')).next_run_at).toISOString()).toBe('2031-05-02T07:00:00.000Z');
    await t.db.query(`update scheduled_jobs set enabled=false where company_id=$1 and key='test_daily_flaky'`, [cid()]);
  });
});
