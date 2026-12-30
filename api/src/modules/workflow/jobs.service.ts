import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { addDays, localDate, zonedInstant } from '../../common/zoned';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { FinanceOutboxService } from '../accounting/finance-outbox.service';
import { LegalContractsService } from '../corporate/contracts.service';
import { ComplianceService } from '../corporate/compliance.service';
import { PromotionsService } from '../promotions/promotions.service';
import { RemindersService } from './reminders.service';

export interface JobDef {
  key: string; title: string; description: string;
  defaultEnabled: boolean; schedule: { kind: 'interval'; minutes: number } | { kind: 'daily'; at: string };
  /** Extra permission a person needs to enable or run this job, on top of workflow.manage (jobs that change the books need accounting.post). */
  requiredPermission?: string;
  run: (companyId: string) => Promise<Record<string, unknown>>;
}
const LEASE_MS = 10 * 60 * 1000;
/** After a failure the job is tried again sooner: 5, 10, 20, 40 ... minutes, at most 6 hours, never later than its normal next run. */
export const retryDelayMs = (failures: number) => Math.min(5 * 60_000 * 2 ** Math.max(0, failures - 1), 6 * 3600_000);

/**
 * Runs recurring work without a person pressing a button. Rules:
 * - Jobs are declared in code, switched on or off per company, and every run is recorded permanently.
 * - Only one instance runs a given job at a time (a lease taken with an atomic update), so two servers never do the same work twice.
 * - Jobs that only send reminders start ENABLED. Jobs that change the books start DISABLED, and enabling one needs the accounting permission too.
 * - A failing job never stops the others; the failure is recorded and the people who manage jobs are told once.
 */
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly defs = new Map<string, JobDef>();
  private timer: NodeJS.Timeout | null = null;

  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly settings: SettingsService,
    private readonly notifications: NotificationsService, private readonly outbox: FinanceOutboxService, private readonly contracts: LegalContractsService, private readonly compliance: ComplianceService, private readonly promotions: PromotionsService, private readonly reminders: RemindersService) {}

  register(d: JobDef) { this.defs.set(d.key, d); }

  onModuleInit() {
    this.register({ key: 'contract_expiry_check', title: 'Contract expiry reminders', description: 'Tells contract owners about contracts ending soon or already ended.', defaultEnabled: true, schedule: { kind: 'daily', at: '08:00' }, run: id => this.contracts.expiryCheckFor(id) });
    this.register({ key: 'compliance_due_check', title: 'Legal obligation reminders', description: 'Tells owners about obligations that are due soon or overdue.', defaultEnabled: true, schedule: { kind: 'daily', at: '08:00' }, run: id => this.compliance.dueCheckFor(id) });
    this.register({ key: 'vehicle_document_check', title: 'Vehicle paper reminders', description: 'Tells fleet managers about registration, insurance, permit and inspection papers expiring soon or expired.', defaultEnabled: true, schedule: { kind: 'daily', at: '08:00' }, run: id => this.reminders.vehicleDocumentsFor(id) });
    this.register({ key: 'policy_ack_reminder', title: 'Policy acknowledgment reminders', description: 'Reminds staff who have not yet acknowledged a mandatory policy in force.', defaultEnabled: true, schedule: { kind: 'daily', at: '09:00' }, run: id => this.reminders.policyAcknowledgmentsFor(id) });
    this.register({ key: 'it_ticket_deadline_check', title: 'IT ticket deadline reminders', description: 'Tells the assignee (or every IT agent if none) about tickets close to or past their resolution deadline.', defaultEnabled: true, schedule: { kind: 'interval', minutes: 30 }, run: id => this.reminders.itTicketDeadlinesFor(id) });
    this.register({ key: 'loyalty_award', title: 'Award loyalty points', description: 'Gives points for completed orders. Does nothing while the points rate is 0.', defaultEnabled: true, schedule: { kind: 'interval', minutes: 60 }, run: id => this.promotions.awardFor(id) });
    this.register({ key: 'finance_outbox_process', title: 'Post waiting accounting events', description: 'Posts business events (completed orders, paid payroll, goods receipts) to the ledger. Changes the books: off until finance turns it on.', defaultEnabled: false,
      schedule: { kind: 'interval', minutes: 15 }, requiredPermission: 'accounting.post', run: id => this.outbox.processFor(id, null) });
  }
  onModuleDestroy() { this.stop(); }

  /** Called once by the server process, never by tests. */
  start(everyMs = 30_000) {
    if (this.timer) return;
    this.timer = setInterval(() => { this.runDue().catch(e => console.error('scheduler tick failed:', e.message)); }, everyMs);
    this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  private async next(companyId: string, schedule: { kind: string; minutes?: number | null; at?: string | null }, from: Date): Promise<Date> {
    if (schedule.kind === 'interval') return new Date(from.getTime() + (schedule.minutes as number) * 60000);
    const tz = await this.settings.getValue<string>(this.db, companyId, 'company.timezone');
    let at = zonedInstant(localDate(from, tz), schedule.at as string, tz);
    if (at.getTime() <= from.getTime()) at = zonedInstant(addDays(localDate(from, tz), 1), schedule.at as string, tz);
    return at;
  }

  /** Makes sure every declared job has a row for the company. Existing rows (and what an administrator chose) are never overwritten. */
  async ensureJobs(companyId: string, now = new Date()) {
    for (const d of this.defs.values()) {
      if ((await this.db.query('select 1 from scheduled_jobs where company_id=$1 and key=$2', [companyId, d.key])).rowCount) continue;
      const next = d.defaultEnabled ? await this.next(companyId, d.schedule.kind === 'interval' ? { kind: 'interval', minutes: d.schedule.minutes } : { kind: 'daily', at: d.schedule.at }, now) : null;
      await this.db.query('insert into scheduled_jobs(company_id,key,title,enabled,schedule_kind,interval_minutes,daily_at,next_run_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing',
        [companyId, d.key, d.title, d.defaultEnabled, d.schedule.kind, d.schedule.kind === 'interval' ? d.schedule.minutes : null, d.schedule.kind === 'daily' ? d.schedule.at : null, next]);
    }
  }
  async ensureAllCompanies(now = new Date()) { for (const c of (await this.db.query('select id from companies')).rows) await this.ensureJobs(c.id, now); }

  // ---- running ----
  /** Runs every enabled job that is due and not held by another runner. Returns what ran. */
  async runDue(now = new Date()) {
    const out: { companyId: string; key: string; status: string }[] = [];
    await this.ensureAllCompanies(now);
    const due = (await this.db.query(`select company_id, key from scheduled_jobs where enabled and next_run_at <= $1 order by next_run_at`, [now])).rows;
    for (const j of due) {
      const claimed = (await this.db.query(`update scheduled_jobs set locked_until=$3 where company_id=$1 and key=$2 and enabled and next_run_at <= $4 and (locked_until is null or locked_until < $4) returning *`,
        [j.company_id, j.key, new Date(now.getTime() + LEASE_MS), now])).rows[0];
      if (!claimed) continue; // another runner took it
      out.push({ companyId: j.company_id, key: j.key, status: await this.execute(claimed, 'schedule', now, null) });
    }
    return out;
  }

  private async execute(job: any, trigger: 'schedule' | 'manual', now: Date, runBy: string | null): Promise<string> {
    const def = this.defs.get(job.key);
    const started = new Date(); let status = 'ok', result: any = null, error: string | null = null;
    try {
      if (!def) throw new Error('job is not registered in this version');
      result = await def.run(job.company_id);
    } catch (e: any) { status = 'error'; error = String(e?.message ?? e).slice(0, 500); }
    const failures = status === 'ok' ? 0 : job.consecutive_failures + 1;
    let next = trigger === 'schedule' ? await this.next(job.company_id, { kind: job.schedule_kind, minutes: job.interval_minutes, at: job.daily_at }, now) : job.next_run_at;
    if (status === 'error' && job.enabled) { const retry = new Date(now.getTime() + retryDelayMs(failures)); if (!next || retry < new Date(next)) next = retry; }
    await this.db.tx(async q => {
      await q.query('insert into job_runs(company_id,job_key,trigger,started_at,finished_at,status,result,error,run_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [job.company_id, job.key, trigger, started, new Date(), status, result ? JSON.stringify(result) : null, error, runBy]);
      await q.query('update scheduled_jobs set locked_until=null, last_run_at=$3, last_status=$4, consecutive_failures=$5, next_run_at=$6 where company_id=$1 and key=$2', [job.company_id, job.key, started, status, failures, next]);
      if (status === 'error' && failures === 1) { // tell the managers once, not on every retry
        for (const m of (await q.query(`select distinct ur.user_id from user_roles ur join role_permissions rp on rp.role_id=ur.role_id join users u on u.id=ur.user_id where rp.permission_code='workflow.manage' and u.company_id=$1 and u.status='active'`, [job.company_id])).rows)
          await this.notifications.notify(q, m.user_id, 'job_failed', { title: job.title, error: String(error).slice(0, 120) });
      }
    });
    return status;
  }

  // ---- management ----
  private async needs(u: AuthUser, key: string) {
    await this.authz.assert(u.id, 'workflow.manage');
    const d = this.defs.get(key);
    if (!d) throw new NotFoundException({ code: 'job_not_found' });
    if (d.requiredPermission) await this.authz.assert(u.id, d.requiredPermission);
    return d;
  }

  async list(u: AuthUser) {
    await this.authz.assertAny(u.id, 'workflow.read');
    await this.ensureJobs(u.companyId);
    return (await this.db.query('select key, title, enabled, schedule_kind, interval_minutes, daily_at, next_run_at, last_run_at, last_status, consecutive_failures from scheduled_jobs where company_id=$1 order by key', [u.companyId])).rows
      .map((r: any) => ({ ...r, description: this.defs.get(r.key)?.description ?? null, requiresPermission: this.defs.get(r.key)?.requiredPermission ?? null }));
  }

  async update(u: AuthUser, key: string, d: { enabled?: boolean; intervalMinutes?: number; dailyAt?: string }) {
    await this.needs(u, key); await this.ensureJobs(u.companyId);
    if (d.intervalMinutes !== undefined && d.dailyAt !== undefined) throw new BadRequestException({ code: 'one_schedule_only' });
    const job = (await this.db.query('select * from scheduled_jobs where company_id=$1 and key=$2', [u.companyId, key])).rows[0];
    const kind = d.intervalMinutes !== undefined ? 'interval' : d.dailyAt !== undefined ? 'daily' : job.schedule_kind;
    const minutes = kind === 'interval' ? (d.intervalMinutes ?? job.interval_minutes) : null, at = kind === 'daily' ? (d.dailyAt ?? job.daily_at) : null;
    const enabled = d.enabled ?? job.enabled;
    const next = enabled ? await this.next(u.companyId, { kind, minutes, at }, new Date()) : null;
    await this.db.tx(async q => {
      await q.query('update scheduled_jobs set enabled=$3, schedule_kind=$4, interval_minutes=$5, daily_at=$6, next_run_at=$7, consecutive_failures=case when $3 and not enabled then 0 else consecutive_failures end, updated_by=$8, updated_at=now() where company_id=$1 and key=$2',
        [u.companyId, key, enabled, kind, minutes, at, next, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'job.configured', entityType: 'scheduled_job', entityId: u.companyId, before: { key, enabled: job.enabled, kind: job.schedule_kind, minutes: job.interval_minutes, at: job.daily_at }, after: { key, enabled, kind, minutes, at } });
    });
    return { key, enabled, schedule: kind === 'interval' ? { everyMinutes: minutes } : { dailyAt: at }, nextRunAt: next };
  }

  /** Runs one job now, for the person who asked. Does not change its schedule. A job already running is not started twice. */
  async runNow(u: AuthUser, key: string) {
    await this.needs(u, key); await this.ensureJobs(u.companyId);
    const now = new Date();
    const claimed = (await this.db.query(`update scheduled_jobs set locked_until=$3 where company_id=$1 and key=$2 and (locked_until is null or locked_until < $4) returning *`, [u.companyId, key, new Date(now.getTime() + LEASE_MS), now])).rows[0];
    if (!claimed) throw new ConflictException({ code: 'job_running' });
    const status = await this.execute(claimed, 'manual', now, u.id);
    const run = (await this.db.query('select id, status, result, error from job_runs where company_id=$1 and job_key=$2 order by id desc limit 1', [u.companyId, key])).rows[0];
    await this.db.tx(q => this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'job.run_manually', entityType: 'scheduled_job', entityId: u.companyId, after: { key, status } }));
    return run;
  }

  async runs(u: AuthUser, key?: string) {
    await this.authz.assertAny(u.id, 'workflow.read');
    return (await this.db.query(`select id, job_key, trigger, started_at, finished_at, status, result, error, run_by from job_runs where company_id=$1 and ($2::text is null or job_key=$2) order by id desc ${pageSql(200)}`, [u.companyId, key ?? null])).rows;
  }
}
