import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { Cipher } from '../../common/crypto';
import { fromCents, toCents } from '../../common/money';
import { localDate } from '../../common/zoned';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { AttendanceService } from '../hr/attendance.service';
import { HrAccess } from '../hr/hr-access';
import { NotificationsService } from '../notifications/notifications.service';
import { FinanceOutboxService } from '../accounting/finance-outbox.service';
import { SettingsService } from '../settings/settings.service';
import { applyRules, RuleDef } from './rules.engine';

export const PAYROLL_RUN = 'payroll_run';
type Run = any;
interface Line { code: string; label: string; kind: 'earning' | 'deduction' | 'employer_cost' | 'reimbursement'; cents: number; source: 'contract' | 'attendance' | 'adjustment' | 'advance' | 'rule'; basis?: number; refId?: string }
const lastDay = (periodStart: string) => { const [y, m] = periodStart.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;
const mx = (...d: string[]) => d.reduce((a, b) => (a > b ? a : b)); const mn = (...d: string[]) => d.reduce((a, b) => (a < b ? a : b));

/** A stored payroll rule as the engine reads it (numbers from numeric columns, the optional bracket adjustments). */
export function ruleFromRow(r: any): RuleDef {
  return { seq: r.seq, code: r.code, label: r.label, kind: r.kind, calc: r.calc, base: r.base, value: r.value === null ? null : Number(r.value), brackets: r.brackets,
    min: r.min_amount === null ? null : Number(r.min_amount), max: r.max_amount === null ? null : Number(r.max_amount), statutory: r.statutory, legalReference: r.legal_reference, adjust: r.adjust ?? null };
}

@Injectable()
export class PayrollRunsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, @Inject('CIPHER') private readonly cipher: Cipher, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly approvals: ApprovalsService, private readonly access: HrAccess, private readonly attendance: AttendanceService, private readonly settings: SettingsService,
    private readonly notifications: NotificationsService, private readonly outbox: FinanceOutboxService) {}

  onModuleInit() {
    this.approvals.register(PAYROLL_RUN,
      async (q, req) => {
        const r = await q.query(`update payroll_runs set status='approved', approved_at=now() where id=$1 and status='validated' returning id`, [(req.payload as any).runId]);
        if (!r.rowCount) throw new Error('payroll run is no longer awaiting approval');
        await this.event(q, (req.payload as any).runId, 'approved', null, 'Approved by management');
      },
      async (q, req) => { // management said no: back to calculated so it can be corrected and reviewed again
        const id = (req.payload as any).runId;
        await q.query(`update payroll_runs set status='calculated', reviewed_by=null, reviewed_at=null, validated_by=null, validated_at=null, approval_id=null, attendance_verified_by=null, attendance_verified_at=null where id=$1 and status='validated'`, [id]);
        await this.event(q, id, 'rejected_by_management', null, 'Management rejected the run');
      },
      async (q, req, actorId) => { // the approver must not have worked on this run
        const id = (req.payload as any).runId;
        if ((await this.participants(q, id)).includes(actorId)) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
  }

  private async event(q: Queryable, runId: string, step: string, actorId: string | null, note?: string) {
    await q.query('insert into payroll_run_events(run_id,step,actor_id,note) values ($1,$2,$3,$4)', [runId, step, actorId, note ?? null]);
  }
  /** Everyone who prepared, calculated, verified, reviewed or validated this run. */
  private async participants(q: Queryable, runId: string, steps = ['created', 'calculated', 'attendance_verified', 'reviewed', 'validated']) {
    return (await q.query('select distinct actor_id from payroll_run_events where run_id=$1 and step = any($2::text[]) and actor_id is not null', [runId, steps])).rows.map((r: any) => r.actor_id as string);
  }
  private async lock(q: Queryable, companyId: string, id: string): Promise<Run> {
    const r = (await q.query('select * from payroll_runs where id=$1 and company_id=$2 for update', [id, companyId])).rows[0];
    if (!r) throw new NotFoundException({ code: 'payroll_run_not_found' });
    return r;
  }
  private async noOneOf(q: Queryable, u: AuthUser, runId: string, steps: string[]) {
    if ((await this.participants(q, runId, steps)).includes(u.id)) throw new ForbiddenException({ code: 'separation_of_duties' });
  }

  // ================= create / calculate =================
  async create(u: AuthUser, periodStart: string) {
    await this.authz.assert(u.id, 'payroll.prepare');
    if (!/^\d{4}-\d{2}-01$/.test(periodStart)) throw new BadRequestException({ code: 'period_must_be_a_month' });
    return this.db.tx(async q => {
      let r;
      try { r = (await q.query('insert into payroll_runs(company_id,period_start,period_end,prepared_by) values ($1,$2,$3,$4) returning *', [u.companyId, periodStart, lastDay(periodStart), u.id])).rows[0]; }
      catch (e: any) { if (e.code === '23505' || String(e.message).includes('one_run_per_period')) throw new ConflictException({ code: 'run_exists' }); throw e; }
      await this.event(q, r.id, 'created', u.id);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'payroll.run.created', entityType: 'payroll_run', entityId: r.id, after: { period: periodStart } });
      return r;
    });
  }

  async calculate(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'payroll.prepare');
    return this.db.tx(async q => {
      const run = await this.lock(q, u.companyId, id);
      if (!['draft', 'calculated'].includes(run.status)) throw new ConflictException({ code: 'run_locked' });
      const rs = (await q.query(`select id from payroll_rule_sets where company_id=$1 and status='active' and effective_from <= $2 order by effective_from desc limit 1`, [u.companyId, run.period_start])).rows[0];
      if (!rs) throw new ConflictException({ code: 'no_active_rule_set' }); // never silently run without an approved rule set
      const rules: RuleDef[] = (await q.query('select * from payroll_rules where rule_set_id=$1 order by seq', [rs.id])).rows.map(ruleFromRow);
      const cfg = {
        dayDiv: await this.settings.getValue<number>(q, u.companyId, 'hr.absence_day_divisor'),
        otMult: await this.settings.getValue<number>(q, u.companyId, 'hr.overtime_multiplier'),
        hoursDiv: await this.settings.getValue<number>(q, u.companyId, 'hr.monthly_hours_divisor'),
      };
      await q.query('delete from payroll_items where run_id=$1', [id]);
      const emps = (await q.query(
        `select * from employees where company_id=$1 and hire_date <= $3 and (status <> 'terminated' or end_date >= $2) order by employee_no`, [u.companyId, run.period_start, run.period_end])).rows;
      const problems: { employeeId: string; code: string }[] = []; const warnings: { employeeId?: string; code: string }[] = [];
      const totals = { gross: 0, ded: 0, net: 0, employer: 0 };
      for (const e of emps) {
        const out = await this.computeEmployee(q, u.companyId, run, e, rules, cfg);
        if (!out) continue;
        warnings.push(...out.warnings.map(code => ({ employeeId: e.id, code })));
        if (out.net < 0) { problems.push({ employeeId: e.id, code: 'negative_net' }); continue; }
        const item = (await q.query(
          `insert into payroll_items(run_id,employee_id,contract_id,base_salary,gross,reimbursements,deductions_total,net,employer_cost,attendance) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
          [id, e.id, out.contractId, fromCents(out.base), fromCents(out.gross), fromCents(out.reimb), fromCents(out.ded), fromCents(out.net), fromCents(out.employer), JSON.stringify(out.attendance)])).rows[0];
        let seq = 1;
        for (const l of out.lines) await q.query('insert into payroll_lines(item_id,seq,code,label,kind,amount,source,basis,ref_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [item.id, seq++, l.code, l.label, l.kind, fromCents(l.cents), l.source, l.basis === undefined ? null : fromCents(l.basis), l.refId ?? null]);
        totals.gross += out.gross; totals.ded += out.ded; totals.net += out.net; totals.employer += out.employer;
      }
      if (problems.length) throw new ConflictException({ code: 'payroll_calculation_failed', problems }); // nothing is saved
      await q.query(`update payroll_runs set status='calculated', rule_set_id=$2, calculated_at=now(), total_gross=$3, total_deductions=$4, total_net=$5, total_employer_cost=$6, warnings=$7, attendance_verified_by=null, attendance_verified_at=null where id=$1`,
        [id, rs.id, fromCents(totals.gross), fromCents(totals.ded), fromCents(totals.net), fromCents(totals.employer), JSON.stringify(warnings)]);
      await this.event(q, id, 'calculated', u.id, `${emps.length} employees considered`);
      return { id, status: 'calculated', employees: (await q.query('select count(*)::int as n from payroll_items where run_id=$1', [id])).rows[0].n, totalNet: fromCents(totals.net), warnings };
    });
  }

  private async computeEmployee(q: Queryable, companyId: string, run: Run, e: any, rules: RuleDef[], cfg: { dayDiv: number; otMult: number; hoursDiv: number }) {
    const ps: string = run.period_start, pe: string = run.period_end;
    const c = (await q.query(`select * from employment_contracts where employee_id=$1 and status in ('active','ended') and start_date <= $3 and (end_date is null or end_date >= $2) order by start_date desc limit 1`, [e.id, ps, pe])).rows[0];
    if (!c) return null;
    const from = mx(ps, e.hire_date, c.start_date), to = mn(pe, e.end_date ?? pe, c.end_date ?? pe);
    if (to < from) return null;
    const warnings: string[] = []; const lines: Line[] = [];
    const employed = days(from, to), inPeriod = days(ps, pe); const prorate = (cents: number) => (employed < inPeriod ? Math.round((cents * employed) / inPeriod) : cents);
    if (employed < inPeriod) warnings.push('prorated_calendar_days');
    const baseFull = toCents(c.base_salary), base = prorate(baseFull);
    lines.push({ code: 'base_salary', label: 'Base salary', kind: 'earning', cents: base, source: 'contract' });
    const items = (await q.query('select code,label,kind,amount from contract_items where contract_id=$1 order by code', [c.id])).rows;
    for (const i of items) lines.push({ code: i.code, label: i.label, kind: i.kind, cents: i.kind === 'earning' ? prorate(toCents(i.amount)) : toCents(i.amount), source: 'contract' });

    const att = await this.attendance.summary(q, companyId, e.id, from, to);
    if (att.scheduledDays === 0) warnings.push('no_schedule_absences_unknown');
    const unpaidDays = att.absentDays + att.unpaidLeaveDays;
    const absence = Math.min(base, Math.round((baseFull / cfg.dayDiv) * unpaidDays));
    if (absence > 0) lines.push({ code: 'absence', label: `Absence / unpaid leave (${unpaidDays} day(s))`, kind: 'deduction', cents: absence, source: 'attendance' });
    if (att.overtimeApprovedMinutes > 0) {
      if (cfg.otMult > 0 && cfg.hoursDiv > 0) lines.push({ code: 'overtime', label: `Overtime (${att.overtimeApprovedMinutes} min)`, kind: 'earning', cents: Math.round((baseFull / cfg.hoursDiv) * (att.overtimeApprovedMinutes / 60) * cfg.otMult), source: 'attendance' });
      else warnings.push('overtime_not_configured');
    }
    const adj = (await q.query(`select kind,label,amount from payroll_adjustments where employee_id=$1 and period_start=$2 and status='approved' order by created_at`, [e.id, ps])).rows;
    for (const a of adj) lines.push({ code: a.kind, label: a.label, kind: a.kind === 'deduction' ? 'deduction' : a.kind === 'reimbursement' ? 'reimbursement' : 'earning', cents: toCents(a.amount), source: 'adjustment' });

    const earnings = lines.filter(l => l.kind === 'earning').reduce((s, l) => s + l.cents, 0);
    const eng = applyRules(rules, { baseSalaryCents: base, grossCents: earnings, preLines: { absence } });
    for (const l of eng.lines) lines.push({ code: l.code, label: l.label, kind: l.kind, cents: l.amountCents, source: 'rule', basis: l.basisCents });

    const reimb = lines.filter(l => l.kind === 'reimbursement').reduce((s, l) => s + l.cents, 0);
    const dedBefore = lines.filter(l => l.kind === 'deduction').reduce((s, l) => s + l.cents, 0);
    let room = Math.max(0, eng.grossCents + reimb - dedBefore);
    const advances = (await q.query(`select id, installment, remaining from employee_advances where employee_id=$1 and status='active' order by created_at`, [e.id])).rows;
    for (const a of advances) {
      const want = Math.min(toCents(a.installment), toCents(a.remaining)); const take = Math.min(want, room);
      if (take < want) warnings.push('advance_partial_recovery');
      if (take > 0) { lines.push({ code: 'advance_recovery', label: 'Salary advance recovery', kind: 'deduction', cents: take, source: 'advance', refId: a.id }); room -= take; }
    }
    const ded = lines.filter(l => l.kind === 'deduction').reduce((s, l) => s + l.cents, 0);
    const employer = lines.filter(l => l.kind === 'employer_cost').reduce((s, l) => s + l.cents, 0);
    return { contractId: c.id, base, gross: eng.grossCents, reimb, ded, net: eng.grossCents + reimb - ded, employer, lines, warnings, attendance: att };
  }

  // ================= workflow =================
  async verifyAttendance(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'payroll.prepare');
    return this.db.tx(async q => {
      const run = await this.lock(q, u.companyId, id);
      if (run.status !== 'calculated') throw new ConflictException({ code: 'run_not_calculated' });
      const items = (await q.query('select i.employee_id, i.attendance, e.employee_no from payroll_items i join employees e on e.id=i.employee_id where i.run_id=$1', [id])).rows;
      const open: { employeeNo: string; pendingCorrections: number; openRecords: number }[] = []; const changed: string[] = [];
      for (const i of items) {
        const snap = i.attendance; const live = await this.attendance.summary(q, u.companyId, i.employee_id, snap.from, snap.to);
        if (live.pendingCorrections > 0 || live.openRecords > 0) open.push({ employeeNo: i.employee_no, pendingCorrections: live.pendingCorrections, openRecords: live.openRecords });
        for (const k of ['absentDays', 'unpaidLeaveDays', 'overtimeApprovedMinutes', 'workedDays', 'scheduledDays'] as const) if (live[k] !== snap[k]) { changed.push(i.employee_no); break; }
      }
      if (open.length) throw new ConflictException({ code: 'attendance_unresolved', employees: open });
      if (changed.length) throw new ConflictException({ code: 'attendance_changed', employees: changed }); // data moved after the calculation: recalculate
      await q.query('update payroll_runs set attendance_verified_by=$2, attendance_verified_at=now() where id=$1', [id, u.id]);
      await this.event(q, id, 'attendance_verified', u.id);
      return { id, attendanceVerified: true };
    });
  }

  async review(u: AuthUser, id: string, note?: string) {
    await this.authz.assert(u.id, 'payroll.review');
    return this.db.tx(async q => {
      const run = await this.lock(q, u.companyId, id);
      if (run.status !== 'calculated') throw new ConflictException({ code: 'run_not_calculated' });
      if (!run.attendance_verified_at) throw new ConflictException({ code: 'attendance_not_verified' });
      await this.noOneOf(q, u, id, ['created', 'calculated', 'attendance_verified']);
      await q.query(`update payroll_runs set status='reviewed', reviewed_by=$2, reviewed_at=now() where id=$1`, [id, u.id]);
      await this.event(q, id, 'reviewed', u.id, note);
      return { id, status: 'reviewed' };
    });
  }

  async sendBack(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'payroll.review');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const run = await this.lock(q, u.companyId, id);
      if (run.status !== 'reviewed') throw new ConflictException({ code: 'run_not_reviewed' });
      await q.query(`update payroll_runs set status='calculated', reviewed_by=null, reviewed_at=null, attendance_verified_by=null, attendance_verified_at=null where id=$1`, [id]);
      await this.event(q, id, 'sent_back', u.id, reason);
      return { id, status: 'calculated' };
    });
  }

  /** Finance confirms the figures and submits the run to management for approval. */
  async validate(u: AuthUser, id: string, note?: string) {
    await this.authz.assert(u.id, 'payroll.validate');
    return this.db.tx(async q => {
      const run = await this.lock(q, u.companyId, id);
      if (run.status !== 'reviewed') throw new ConflictException({ code: 'run_not_reviewed' });
      await this.noOneOf(q, u, id, ['created', 'calculated', 'attendance_verified', 'reviewed']);
      const req = await this.approvals.request(q, u, PAYROLL_RUN, { runId: id }, { amount: Number(run.total_net), reason: `Payroll ${String(run.period_start).slice(0, 7)}` });
      await q.query(`update payroll_runs set status='validated', validated_by=$2, validated_at=now(), approval_id=$3 where id=$1`, [id, u.id, req.id]);
      await this.event(q, id, 'validated', u.id, note);
      return { id, status: 'validated', approvalId: req.id };
    });
  }

  async pay(u: AuthUser, id: string, d: { method: string; reference: string; paidOn: string }) {
    await this.authz.assert(u.id, 'payroll.pay');
    return this.db.tx(async q => {
      const run = await this.lock(q, u.companyId, id);
      if (run.status !== 'approved') throw new ConflictException({ code: 'run_not_approved' });
      await this.noOneOf(q, u, id, ['created', 'calculated', 'attendance_verified']);
      if (d.paidOn > localDate(new Date(), await this.settings.getValue<string>(q, u.companyId, 'company.timezone'))) throw new BadRequestException({ code: 'invalid_date' });
      await q.query(`update payroll_items i set payslip_no = 'PS-' || to_char($2::date, 'YYYYMM') || '-' || (select employee_no from employees e where e.id=i.employee_id) where run_id=$1`, [id, run.period_start]);
      await q.query(`update payroll_runs set status='paid', paid_by=$2, paid_at=$3, payment_method=$4, payment_reference=$5 where id=$1`, [id, u.id, `${d.paidOn}T12:00:00Z`, d.method, d.reference]);
      const rec = (await q.query(`select l.ref_id as advance_id, l.amount from payroll_lines l join payroll_items i on i.id=l.item_id where i.run_id=$1 and l.source='advance'`, [id])).rows;
      for (const r of rec) {
        await q.query('insert into advance_repayments(advance_id,run_id,amount) values ($1,$2,$3)', [r.advance_id, id, r.amount]);
        await q.query(`update employee_advances set remaining = remaining - $2, status = case when remaining - $2 <= 0 then 'settled' else status end where id=$1`, [r.advance_id, r.amount]);
      }
      const staff = (await q.query(`select e.user_id from payroll_items i join employees e on e.id=i.employee_id where i.run_id=$1 and e.user_id is not null`, [id])).rows;
      for (const s of staff) await this.notifications.notify(q, s.user_id, 'payslip_available', { period: String(run.period_start).slice(0, 7) });
      await this.outbox.enqueue(q, u.companyId, 'payroll_paid', id, { at: `${d.paidOn}T12:00:00Z` });
      await this.event(q, id, 'paid', u.id, `${d.method} ${d.reference}`);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'payroll.run.paid', entityType: 'payroll_run', entityId: id, after: { method: d.method, reference: d.reference, totalNet: run.total_net } });
      return { id, status: 'paid' };
    });
  }

  async cancel(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'payroll.prepare');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const run = await this.lock(q, u.companyId, id);
      if (!['draft', 'calculated', 'reviewed'].includes(run.status)) throw new ConflictException({ code: 'run_locked' });
      await q.query(`update payroll_runs set status='cancelled' where id=$1`, [id]);
      await this.event(q, id, 'cancelled', u.id, reason);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'payroll.run.cancelled', entityType: 'payroll_run', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }

  // ================= reading =================
  async list(u: AuthUser) {
    await this.authz.assert(u.id, 'payroll.read');
    return (await this.db.query(`select id, period_start, period_end, status, total_gross::text, total_deductions::text, total_net::text, total_employer_cost::text, warnings, attendance_verified_at, prepared_by, reviewed_by, validated_by, paid_by from payroll_runs where company_id=$1 order by period_start desc`, [u.companyId])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'payroll.read');
    const run = (await this.db.query('select * from payroll_runs where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!run) throw new NotFoundException({ code: 'payroll_run_not_found' });
    const items = (await this.db.query(`select i.id, i.employee_id, i.payslip_no, e.employee_no, e.full_name, i.base_salary::text, i.gross::text, i.reimbursements::text, i.deductions_total::text, i.net::text, i.employer_cost::text from payroll_items i join employees e on e.id=i.employee_id where i.run_id=$1 order by e.employee_no`, [id])).rows;
    const events = (await this.db.query('select step, actor_id, note, created_at from payroll_run_events where run_id=$1 order by id', [id])).rows;
    await this.db.tx(q => this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'payroll.run.viewed', entityType: 'payroll_run', entityId: id })); // salary figures: access is logged
    return { ...run, items, events };
  }

  async item(u: AuthUser, runId: string, itemId: string) {
    await this.authz.assert(u.id, 'payroll.read');
    const it = (await this.db.query(`select i.*, e.employee_no, e.full_name from payroll_items i join payroll_runs r on r.id=i.run_id join employees e on e.id=i.employee_id where i.id=$1 and i.run_id=$2 and r.company_id=$3`, [itemId, runId, u.companyId])).rows[0];
    if (!it) throw new NotFoundException({ code: 'payslip_not_found' });
    it.lines = (await this.db.query('select seq, code, label, kind, amount::text, source, basis::text from payroll_lines where item_id=$1 order by seq', [itemId])).rows;
    return it;
  }

  /** Employees whose pay moved by more than the configured percentage versus the previous run. */
  async variance(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'payroll.read');
    const run = (await this.db.query('select * from payroll_runs where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!run) throw new NotFoundException({ code: 'payroll_run_not_found' });
    const threshold = await this.settings.getValue<number>(this.db, u.companyId, 'payroll.variance_flag_pct');
    const prev = (await this.db.query(`select id from payroll_runs where company_id=$1 and period_start < $2 and status <> 'cancelled' order by period_start desc limit 1`, [u.companyId, run.period_start])).rows[0];
    const rows = (await this.db.query(
      `select e.employee_no, e.full_name, i.net::float as net, p.net::float as previous_net from payroll_items i join employees e on e.id=i.employee_id
         left join payroll_items p on p.employee_id=i.employee_id and p.run_id=$2 where i.run_id=$1 order by e.employee_no`, [id, prev?.id ?? null])).rows;
    return { thresholdPct: threshold, previousRunId: prev?.id ?? null, employees: rows.map((r: any) => {
      const pct = r.previous_net === null ? null : r.previous_net === 0 ? (r.net === 0 ? 0 : 100) : Math.round(((r.net - r.previous_net) / r.previous_net) * 1000) / 10;
      return { ...r, changePct: pct, flag: r.previous_net === null ? 'new_in_payroll' : Math.abs(pct as number) > threshold ? 'large_change' : null };
    }) };
  }

  /** Bank details for the payment file. Only after approval, only for the payer, and every export is logged. */
  async transferList(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'payroll.pay');
    const run = (await this.db.query('select status from payroll_runs where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!run) throw new NotFoundException({ code: 'payroll_run_not_found' });
    if (!['approved', 'paid'].includes(run.status)) throw new ConflictException({ code: 'run_not_approved' });
    const rows = (await this.db.query(`select e.employee_no, e.full_name, e.bank_account_enc, i.net::text from payroll_items i join employees e on e.id=i.employee_id where i.run_id=$1 order by e.employee_no`, [id])).rows;
    await this.db.tx(q => this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'payroll.transfer_list.exported', entityType: 'payroll_run', entityId: id, after: { rows: rows.length } }));
    return rows.map((r: any) => ({ employee_no: r.employee_no, full_name: r.full_name, bank_account: r.bank_account_enc ? this.cipher.decrypt(r.bank_account_enc) : null, net: r.net }));
  }

  // ================= employee self-service =================
  async myPayslips(u: AuthUser) {
    const e = await this.access.selfOrThrow(this.db, u);
    return (await this.db.query(`select i.id, i.payslip_no, r.period_start, i.net::text from payroll_items i join payroll_runs r on r.id=i.run_id where i.employee_id=$1 and r.status='paid' order by r.period_start desc`, [e.id])).rows;
  }
  async myPayslip(u: AuthUser, itemId: string) {
    const e = await this.access.selfOrThrow(this.db, u);
    const it = (await this.db.query(
      `select i.id, i.payslip_no, i.base_salary::text, i.gross::text, i.reimbursements::text, i.deductions_total::text, i.net::text, r.period_start, r.period_end, r.paid_at, r.payment_method, e.employee_no, e.full_name, c.name as company
         from payroll_items i join payroll_runs r on r.id=i.run_id join employees e on e.id=i.employee_id join companies c on c.id=e.company_id where i.id=$1 and i.employee_id=$2 and r.status='paid'`, [itemId, e.id])).rows[0];
    if (!it) throw new NotFoundException({ code: 'payslip_not_found' }); // someone else's, or not paid yet
    const lines = (await this.db.query(`select code, label, kind, amount::text from payroll_lines where item_id=$1 and kind <> 'employer_cost' order by seq`, [itemId])).rows; // employer costs are not shown to employees
    return { ...it, lines };
  }
}
