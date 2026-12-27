import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { addDays, localDate, zonedInstant } from '../../common/zoned';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';
import { Emp, HrAccess } from './hr-access';

export const CORRECTION = 'attendance_correction';
const MS_MIN = 60000;

export interface Shift { start: Date; end: Date; breakMin: number; minutes: number }
export interface AttendanceSummary { from: string; to: string; scheduledDays: number; workedDays: number; paidLeaveDays: number; unpaidLeaveDays: number; absentDays: number; absentDates: string[]; lateMinutes: number; overtimeApprovedMinutes: number; overtimeUnapprovedMinutes: number; pendingCorrections: number; openRecords: number }

@Injectable()
export class AttendanceService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly access: HrAccess, private readonly audit: AuditService,
    private readonly approvals: ApprovalsService, private readonly settings: SettingsService) {}

  onModuleInit() {
    this.approvals.register(CORRECTION, async (q, req) => {
      const c = (await q.query(`select * from attendance_corrections where id=$1 and status='pending' for update`, [(req.payload as any).correctionId])).rows[0];
      if (!c) throw new Error('correction is no longer pending');
      const f = await this.fields(q, req.company_id, c.employee_id, String(c.work_date).slice(0, 10), new Date(c.new_clock_in), new Date(c.new_clock_out));
      const clash = (await q.query(
        `select 1 from attendance_records where employee_id=$1 and id is distinct from $4::uuid and tstzrange(clock_in, coalesce(clock_out, 'infinity'), '[)') && tstzrange($2, $3, '[)')`,
        [c.employee_id, c.new_clock_in, c.new_clock_out, c.record_id])).rowCount;
      if (clash) throw new Error('corrected times overlap another attendance record');
      if (c.record_id) await q.query(`update attendance_records set clock_in=$2, clock_out=$3, late_minutes=$4, worked_minutes=$5, overtime_minutes=$6, overtime_approved_by=null where id=$1`, [c.record_id, c.new_clock_in, c.new_clock_out, f.late, f.worked, f.overtime]);
      else await q.query(`insert into attendance_records(employee_id,work_date,clock_in,clock_out,method,late_minutes,worked_minutes,overtime_minutes) values ($1,$2,$3,$4,'correction',$5,$6,$7)`, [c.employee_id, c.work_date, c.new_clock_in, c.new_clock_out, f.late, f.worked, f.overtime]);
      await q.query(`update attendance_corrections set status='approved' where id=$1`, [c.id]);
    }, async (q, req) => { await q.query(`update attendance_corrections set status='rejected' where id=$1`, [(req.payload as any).correctionId]); });
  }

  private tz(q: Queryable, companyId: string) { return this.settings.getValue<string>(q, companyId, 'company.timezone'); }

  // ---------- shifts ----------
  async createTemplate(u: AuthUser, d: { name: string; startTime: string; endTime: string; breakMinutes?: number }) {
    await this.access.authz.assert(u.id, 'hr.attendance.manage');
    try { return (await this.db.query('insert into shift_templates(company_id,name,start_time,end_time,break_minutes) values ($1,$2,$3,$4,$5) returning *', [u.companyId, d.name, d.startTime, d.endTime, d.breakMinutes ?? 0])).rows[0]; }
    catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'duplicate_shift' }); throw e; }
  }
  async listTemplates(u: AuthUser) { await this.access.authz.assertAny(u.id, 'hr.attendance.read'); return (await this.db.query('select * from shift_templates where company_id=$1 order by name', [u.companyId])).rows; }

  async assign(u: AuthUser, employeeId: string, templateId: string, dates: string[]) {
    if (!dates.length || dates.length > 62) throw new BadRequestException({ code: 'invalid_dates' });
    return this.db.tx(async q => {
      const e = await this.access.load(q, u.companyId, employeeId, true); await this.access.assert(q, u, 'hr.attendance.manage', e);
      if (e.status === 'terminated') throw new ConflictException({ code: 'employee_terminated' });
      if (!(await q.query('select 1 from shift_templates where id=$1 and company_id=$2', [templateId, u.companyId])).rowCount) throw new NotFoundException({ code: 'shift_not_found' });
      for (const d of dates) await q.query('insert into employee_shifts(employee_id,work_date,template_id) values ($1,$2,$3) on conflict (employee_id, work_date) do update set template_id=excluded.template_id', [employeeId, d, templateId]);
      return { assigned: dates.length };
    });
  }

  async shiftFor(q: Queryable, companyId: string, employeeId: string, workDate: string): Promise<Shift | null> {
    const s = (await q.query(`select t.start_time::text as st, t.end_time::text as et, t.break_minutes from employee_shifts es join shift_templates t on t.id=es.template_id where es.employee_id=$1 and es.work_date=$2`, [employeeId, workDate])).rows[0];
    if (!s) return null;
    const tz = await this.tz(q, companyId);
    const start = zonedInstant(workDate, s.st.slice(0, 5), tz); let end = zonedInstant(workDate, s.et.slice(0, 5), tz);
    if (end <= start) end = new Date(end.getTime() + 86400000); // overnight shift
    return { start, end, breakMin: s.break_minutes, minutes: Math.max(0, Math.round((end.getTime() - start.getTime()) / MS_MIN) - s.break_minutes) };
  }

  /** Late, worked and overtime minutes for a pair of times, using the day's shift if there is one. */
  private async fields(q: Queryable, companyId: string, employeeId: string, workDate: string, inAt: Date, outAt: Date | null) {
    const shift = await this.shiftFor(q, companyId, employeeId, workDate);
    const grace = await this.settings.getValue<number>(q, companyId, 'hr.late_grace_min');
    const late = shift ? Math.max(0, Math.floor((inAt.getTime() - shift.start.getTime()) / MS_MIN) - grace) : 0;
    if (!outAt) return { late, worked: null as number | null, overtime: 0 };
    const worked = Math.max(0, Math.round((outAt.getTime() - inAt.getTime()) / MS_MIN) - (shift?.breakMin ?? 0));
    return { late, worked, overtime: shift ? Math.max(0, worked - shift.minutes) : 0 }; // overtime only exists relative to a scheduled shift
  }

  // ---------- clocking ----------
  async clockIn(u: AuthUser) {
    return this.db.tx(async q => {
      const e = await this.access.selfOrThrow(q, u);
      if (e.status !== 'active') throw new ConflictException({ code: 'employee_not_active' });
      const now = new Date(); const workDate = localDate(now, await this.tz(q, u.companyId)); const f = await this.fields(q, u.companyId, e.id, workDate, now, null);
      try { return (await q.query(`insert into attendance_records(employee_id,work_date,clock_in,method,late_minutes) values ($1,$2,$3,'mobile',$4) returning id, work_date, clock_in, late_minutes`, [e.id, workDate, now, f.late])).rows[0]; }
      catch (err: any) { if (err.code === '23505' || String(err.message).includes('one_open_record')) throw new ConflictException({ code: 'already_clocked_in' }); throw err; }
    });
  }

  async clockOut(u: AuthUser) {
    return this.db.tx(async q => {
      const e = await this.access.selfOrThrow(q, u);
      const r = (await q.query('select * from attendance_records where employee_id=$1 and clock_out is null for update', [e.id])).rows[0];
      if (!r) throw new ConflictException({ code: 'not_clocked_in' });
      const out = new Date(); if (out <= new Date(r.clock_in)) throw new ConflictException({ code: 'not_clocked_in' });
      const f = await this.fields(q, u.companyId, e.id, String(r.work_date).slice(0, 10), new Date(r.clock_in), out);
      return (await q.query('update attendance_records set clock_out=$2, worked_minutes=$3, overtime_minutes=$4 where id=$1 returning id, work_date, clock_in, clock_out, worked_minutes, overtime_minutes', [r.id, out, f.worked, f.overtime])).rows[0];
    });
  }

  // ---------- corrections ----------
  async requestCorrection(u: AuthUser, d: { employeeId?: string; recordId?: string; workDate: string; clockIn: string; clockOut: string; reason: string }) {
    return this.db.tx(async q => {
      const self = await this.access.forUser(q, u.id);
      let e: Emp;
      if (!d.employeeId || (self && d.employeeId === self.id)) { e = await this.access.selfOrThrow(q, u); }
      else { e = await this.access.load(q, u.companyId, d.employeeId, true); await this.access.assert(q, u, 'hr.attendance.manage', e); } // HR may file on someone's behalf
      const inAt = new Date(d.clockIn), outAt = new Date(d.clockOut);
      if (isNaN(+inAt) || isNaN(+outAt) || outAt <= inAt || outAt.getTime() - inAt.getTime() > 24 * 3600000 || outAt > new Date()) throw new BadRequestException({ code: 'invalid_times' });
      const tz = await this.tz(q, u.companyId);
      const today = localDate(new Date(), tz);
      const window = await this.settings.getValue<number>(q, u.companyId, 'hr.max_correction_days');
      if (d.workDate > today || d.workDate < addDays(today, -window)) throw new BadRequestException({ code: 'correction_window' });
      if (d.recordId && !(await q.query('select 1 from attendance_records where id=$1 and employee_id=$2 and work_date=$3', [d.recordId, e.id, d.workDate])).rowCount) throw new NotFoundException({ code: 'record_not_found' });
      const c = (await q.query(
        `insert into attendance_corrections(employee_id,record_id,work_date,new_clock_in,new_clock_out,reason,requested_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [e.id, d.recordId ?? null, d.workDate, inAt, outAt, d.reason, u.id])).rows[0];
      const req = await this.approvals.request(q, u, CORRECTION, { correctionId: c.id, employeeId: e.id }, { reason: d.reason, branchId: e.branch_id });
      await q.query('update attendance_corrections set approval_id=$2 where id=$1', [c.id, req.id]);
      return { correctionId: c.id, approvalId: req.id };
    });
  }

  async approveOvertime(u: AuthUser, recordId: string) {
    return this.db.tx(async q => {
      const r = (await q.query('select r.*, e.company_id from attendance_records r join employees e on e.id=r.employee_id where r.id=$1 for update of r', [recordId])).rows[0];
      if (!r || r.company_id !== u.companyId) throw new NotFoundException({ code: 'record_not_found' });
      const e = await this.access.load(q, u.companyId, r.employee_id); await this.access.assertManagerOr(q, u, 'hr.attendance.approve', e);
      if (!r.clock_out || r.overtime_minutes <= 0) throw new ConflictException({ code: 'no_overtime' });
      await q.query('update attendance_records set overtime_approved_by=$2 where id=$1', [recordId, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'overtime.approved', entityType: 'attendance', entityId: recordId, after: { minutes: r.overtime_minutes } });
      return { id: recordId, overtimeMinutes: r.overtime_minutes };
    });
  }

  // ---------- reading ----------
  async mine(u: AuthUser, from: string, to: string) {
    const e = await this.access.selfOrThrow(this.db, u);
    return (await this.db.query('select id, work_date, clock_in, clock_out, late_minutes, worked_minutes, overtime_minutes, (overtime_approved_by is not null) as overtime_approved from attendance_records where employee_id=$1 and work_date between $2 and $3 order by clock_in', [e.id, from, to])).rows;
  }

  async records(u: AuthUser, employeeId: string, from: string, to: string) {
    const e = await this.access.load(this.db, u.companyId, employeeId);
    if (!(await this.access.isLineManager(this.db, u.id, e))) await this.access.assert(this.db, u, 'hr.attendance.read', e);
    return (await this.db.query('select id, work_date, clock_in, clock_out, method, late_minutes, worked_minutes, overtime_minutes, (overtime_approved_by is not null) as overtime_approved from attendance_records where employee_id=$1 and work_date between $2 and $3 order by clock_in', [employeeId, from, to])).rows;
  }

  async scheduleOf(u: AuthUser, employeeId: string, from: string, to: string) {
    const e = await this.access.load(this.db, u.companyId, employeeId);
    if (e.user_id !== u.id && !(await this.access.isLineManager(this.db, u.id, e))) await this.access.assert(this.db, u, 'hr.attendance.read', e);
    return (await this.db.query(`select es.work_date, t.name, t.start_time::text, t.end_time::text from employee_shifts es join shift_templates t on t.id=es.template_id where es.employee_id=$1 and es.work_date between $2 and $3 order by es.work_date`, [employeeId, from, to])).rows;
  }

  /** Everything payroll and the absence report need about one employee over a date range. */
  async summary(q: Queryable, companyId: string, employeeId: string, from: string, to: string): Promise<AttendanceSummary> {
    const shifts = (await q.query(`select work_date::text as d from employee_shifts where employee_id=$1 and work_date between $2 and $3`, [employeeId, from, to])).rows.map((r: any) => r.d as string);
    const holidays = new Set((await q.query(`select day::text as d from holidays where company_id=$1 and day between $2 and $3`, [companyId, from, to])).rows.map((r: any) => r.d));
    const worked = new Set((await q.query(`select distinct work_date::text as d from attendance_records where employee_id=$1 and work_date between $2 and $3`, [employeeId, from, to])).rows.map((r: any) => r.d));
    const leaves = (await q.query(
      `select r.start_date::text as s, r.end_date::text as e, lt.paid from leave_requests r join leave_types lt on lt.id=r.leave_type_id where r.employee_id=$1 and r.status='approved' and r.start_date <= $3 and r.end_date >= $2`, [employeeId, from, to])).rows;
    const leaveOn = (d: string) => leaves.find((l: any) => l.s <= d && d <= l.e);
    let scheduled = 0, workedDays = 0, paid = 0, unpaid = 0, absent = 0; const absentDates: string[] = [];
    for (const d of shifts) {
      if (holidays.has(d)) continue;
      scheduled++;
      const l = leaveOn(d);
      if (l) { l.paid ? paid++ : unpaid++; continue; }
      if (worked.has(d)) workedDays++; else { absent++; absentDates.push(d); }
    }
    const agg = (await q.query(
      `select coalesce(sum(late_minutes),0)::int as late, coalesce(sum(overtime_minutes) filter (where overtime_approved_by is not null),0)::int as ot_ok,
              coalesce(sum(overtime_minutes) filter (where overtime_approved_by is null),0)::int as ot_pending, count(*) filter (where clock_out is null)::int as open_n
         from attendance_records where employee_id=$1 and work_date between $2 and $3`, [employeeId, from, to])).rows[0];
    const pending = (await q.query(`select count(*)::int as n from attendance_corrections where employee_id=$1 and status='pending' and work_date between $2 and $3`, [employeeId, from, to])).rows[0].n;
    return { from, to, scheduledDays: scheduled, workedDays, paidLeaveDays: paid, unpaidLeaveDays: unpaid, absentDays: absent, absentDates: absentDates.sort(), lateMinutes: agg.late,
      overtimeApprovedMinutes: agg.ot_ok, overtimeUnapprovedMinutes: agg.ot_pending, pendingCorrections: pending, openRecords: agg.open_n };
  }

  async summaryFor(u: AuthUser, employeeId: string, from: string, to: string) {
    const e = await this.access.load(this.db, u.companyId, employeeId);
    if (e.user_id !== u.id && !(await this.access.isLineManager(this.db, u.id, e))) await this.access.assert(this.db, u, 'hr.attendance.read', e);
    return this.summary(this.db, u.companyId, employeeId, from, to);
  }
}
