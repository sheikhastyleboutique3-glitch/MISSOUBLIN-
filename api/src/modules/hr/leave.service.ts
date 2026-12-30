import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { addDays, dayOfWeek, localDate } from '../../common/zoned';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { HrAccess } from './hr-access';

const dup = (e: any) => e.code === '23505' || String(e.message).includes('unique') || String(e.message).includes('duplicate');

/** Leave balance = sum of the ledger. Entitlements are granted by HR; no statutory accrual rule is assumed. */
@Injectable()
export class LeaveService {
  constructor(@Inject(DB) private readonly db: Db, private readonly access: HrAccess, private readonly audit: AuditService,
    private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  // ---- setup ----
  async createType(u: AuthUser, d: { code: string; name: string; paid?: boolean; tracked?: boolean; requiresDocument?: boolean }) {
    await this.access.authz.assert(u.id, 'hr.leave.manage');
    try { return (await this.db.query('insert into leave_types(company_id,code,name,paid,tracked,requires_document) values ($1,$2,$3,$4,$5,$6) returning *', [u.companyId, d.code, d.name, d.paid ?? true, !!d.tracked, !!d.requiresDocument])).rows[0]; }
    catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_leave_type' }); throw e; }
  }
  async listTypes(u: AuthUser) { return (await this.db.query('select * from leave_types where company_id=$1 and active order by name', [u.companyId])).rows; }

  async addHoliday(u: AuthUser, day: string, name: string) {
    await this.access.authz.assert(u.id, 'hr.leave.manage');
    try { await this.db.query('insert into holidays(company_id,day,name) values ($1,$2,$3)', [u.companyId, day, name]); } catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_holiday' }); throw e; }
    return { day, name };
  }
  async holidays(u: AuthUser, year: number) { if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException({ code: 'invalid_year' }); return (await this.db.query(`select day::text, name from holidays where company_id=$1 and day between $2 and $3 order by day`, [u.companyId, `${year}-01-01`, `${year}-12-31`])).rows; }

  // ---- balances ----
  private async balance(q: Queryable, employeeId: string, typeId: string) {
    return Number((await q.query('select coalesce(sum(delta),0)::text as b from leave_ledger where employee_id=$1 and leave_type_id=$2', [employeeId, typeId])).rows[0].b);
  }
  private async reserved(q: Queryable, employeeId: string, typeId: string) {
    return Number((await q.query(`select coalesce(sum(days),0)::text as d from leave_requests where employee_id=$1 and leave_type_id=$2 and status='pending'`, [employeeId, typeId])).rows[0].d);
  }

  async grant(u: AuthUser, employeeId: string, typeId: string, days: number, reason: string) {
    return this.db.tx(async q => {
      const e = await this.access.load(q, u.companyId, employeeId, true); await this.access.assert(q, u, 'hr.leave.manage', e);
      const t = (await q.query('select tracked from leave_types where id=$1 and company_id=$2', [typeId, u.companyId])).rows[0];
      if (!t) throw new NotFoundException({ code: 'leave_type_not_found' });
      if (!t.tracked) throw new BadRequestException({ code: 'leave_type_not_tracked' });
      if (days === 0) throw new BadRequestException({ code: 'invalid_quantity' });
      if ((await this.balance(q, employeeId, typeId)) + days < 0) throw new ConflictException({ code: 'insufficient_leave_balance' });
      await q.query(`insert into leave_ledger(employee_id,leave_type_id,delta,reason,ref_type,actor_id) values ($1,$2,$3,$4,'grant',$5)`, [employeeId, typeId, days, reason, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'leave.granted', entityType: 'employee', entityId: employeeId, after: { typeId, days }, reason });
      return { balance: await this.balance(q, employeeId, typeId) };
    });
  }

  async myBalances(u: AuthUser) {
    const e = await this.access.selfOrThrow(this.db, u);
    const types = (await this.db.query(`select id, code, name from leave_types where company_id=$1 and tracked and active order by name`, [u.companyId])).rows;
    const out = [];
    for (const t of types) { const b = await this.balance(this.db, e.id, t.id), r = await this.reserved(this.db, e.id, t.id); out.push({ ...t, balance: b, pending: r, available: b - r }); }
    return out;
  }
  async balancesOf(u: AuthUser, employeeId: string) {
    const e = await this.access.load(this.db, u.companyId, employeeId);
    if (e.user_id !== u.id && !(await this.access.isLineManager(this.db, u.id, e))) await this.access.assert(this.db, u, 'hr.leave.manage', e);
    const types = (await this.db.query(`select id, code, name from leave_types where company_id=$1 and tracked and active order by name`, [u.companyId])).rows;
    return Promise.all(types.map(async (t: any) => ({ ...t, balance: await this.balance(this.db, employeeId, t.id) })));
  }

  /** Counts working days: skips the configured weekend days and public holidays. */
  async countDays(q: Queryable, companyId: string, start: string, end: string) {
    const weekend = await this.settings.getValue<number[]>(q, companyId, 'hr.weekend_days');
    const hol = new Set((await q.query(`select day::text as d from holidays where company_id=$1 and day between $2 and $3`, [companyId, start, end])).rows.map((r: any) => r.d));
    let n = 0; for (let d = start; d <= end; d = addDays(d, 1)) if (!weekend.includes(dayOfWeek(d)) && !hol.has(d)) n++;
    return n;
  }

  // ---- requests ----
  async request(u: AuthUser, d: { leaveTypeId: string; startDate: string; endDate: string; reason?: string }) {
    return this.db.tx(async q => {
      const e = await this.access.selfOrThrow(q, u);
      if (e.status !== 'active') throw new ConflictException({ code: 'employee_not_active' });
      const t = (await q.query('select * from leave_types where id=$1 and company_id=$2 and active', [d.leaveTypeId, u.companyId])).rows[0];
      if (!t) throw new NotFoundException({ code: 'leave_type_not_found' });
      if (d.endDate < d.startDate || (Date.parse(d.endDate) - Date.parse(d.startDate)) / 86400000 > 365) throw new BadRequestException({ code: 'invalid_date' });
      const days = await this.countDays(q, u.companyId, d.startDate, d.endDate);
      if (days <= 0) throw new BadRequestException({ code: 'no_working_days' });
      if ((await q.query(`select 1 from leave_requests where employee_id=$1 and status in ('pending','approved') and start_date <= $3 and end_date >= $2`, [e.id, d.startDate, d.endDate])).rowCount) throw new ConflictException({ code: 'leave_overlap' });
      if (t.tracked && (await this.balance(q, e.id, t.id)) - (await this.reserved(q, e.id, t.id)) < days) throw new ConflictException({ code: 'insufficient_leave_balance' });
      return (await q.query('insert into leave_requests(employee_id,leave_type_id,start_date,end_date,days,reason) values ($1,$2,$3,$4,$5,$6) returning *', [e.id, t.id, d.startDate, d.endDate, days, d.reason ?? null])).rows[0];
    });
  }

  async decide(u: AuthUser, id: string, d: { approve: boolean; note?: string; documentVerified?: boolean }) {
    return this.db.tx(async q => {
      const r = (await q.query('select r.*, e.company_id from leave_requests r join employees e on e.id=r.employee_id where r.id=$1 for update of r', [id])).rows[0];
      if (!r || r.company_id !== u.companyId) throw new NotFoundException({ code: 'leave_request_not_found' });
      const e = await this.access.load(q, u.companyId, r.employee_id);
      await this.access.assertManagerOr(q, u, 'hr.leave.approve', e); // line manager or HR; never the employee themselves
      if (r.status !== 'pending') throw new ConflictException({ code: 'leave_not_pending' });
      const t = (await q.query('select * from leave_types where id=$1', [r.leave_type_id])).rows[0];
      if (!d.approve && (!d.note || d.note.trim().length < 3)) throw new BadRequestException({ code: 'reason_required' });
      if (d.approve) {
        if (t.requires_document && !d.documentVerified) throw new BadRequestException({ code: 'document_required' });
        if (t.tracked) {
          if ((await this.balance(q, e.id, t.id)) < Number(r.days)) throw new ConflictException({ code: 'insufficient_leave_balance' });
          await q.query(`insert into leave_ledger(employee_id,leave_type_id,delta,reason,ref_type,ref_id,actor_id) values ($1,$2,$3,'Leave taken','leave_request',$4,$5)`, [e.id, t.id, -Number(r.days), id, u.id]);
        }
      }
      await q.query(`update leave_requests set status=$2, decided_by=$3, decision_note=$4, decided_at=now() where id=$1`, [id, d.approve ? 'approved' : 'rejected', u.id, d.note ?? null]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: d.approve ? 'leave.approved' : 'leave.rejected', entityType: 'leave_request', entityId: id, reason: d.note });
      if (e.user_id) await this.notifications.notify(q, e.user_id, d.approve ? 'leave_approved' : 'leave_rejected', { from: String(r.start_date).slice(0, 10), to: String(r.end_date).slice(0, 10) });
      return { id, status: d.approve ? 'approved' : 'rejected' };
    });
  }

  async cancel(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const e = await this.access.selfOrThrow(q, u);
      const r = (await q.query('select * from leave_requests where id=$1 and employee_id=$2 for update', [id, e.id])).rows[0];
      if (!r) throw new NotFoundException({ code: 'leave_request_not_found' });
      if (r.status === 'pending') { await q.query(`update leave_requests set status='cancelled' where id=$1`, [id]); return { id, status: 'cancelled' }; }
      if (r.status !== 'approved') throw new ConflictException({ code: 'leave_not_cancellable' });
      if (String(r.start_date).slice(0, 10) <= localDate(new Date(), await this.settings.getValue<string>(q, u.companyId, 'company.timezone'))) throw new ConflictException({ code: 'leave_started' });
      const t = (await q.query('select tracked from leave_types where id=$1', [r.leave_type_id])).rows[0];
      if (t.tracked) await q.query(`insert into leave_ledger(employee_id,leave_type_id,delta,reason,ref_type,ref_id,actor_id) values ($1,$2,$3,'Leave cancelled','leave_request',$4,$5)`, [e.id, r.leave_type_id, Number(r.days), id, u.id]);
      await q.query(`update leave_requests set status='cancelled' where id=$1`, [id]);
      return { id, status: 'cancelled' };
    });
  }

  async mine(u: AuthUser) {
    const e = await this.access.selfOrThrow(this.db, u);
    return (await this.db.query(`select r.id, r.start_date::text, r.end_date::text, r.days::text, r.status, r.decision_note, lt.name as type from leave_requests r join leave_types lt on lt.id=r.leave_type_id where r.employee_id=$1 order by r.start_date desc ${pageSql(100)}`, [e.id])).rows;
  }

  /** Requests waiting for this person: their direct reports, or everyone in the branches their permission covers. */
  async pending(u: AuthUser) {
    const sc = await this.access.authz.scopeFor(u.id, 'hr.leave.approve');
    const me = await this.access.forUser(this.db, u.id);
    return (await this.db.query(
      `select r.id, e.id as employee_id, e.full_name, lt.name as type, r.start_date::text, r.end_date::text, r.days::text, r.reason from leave_requests r
         join employees e on e.id=r.employee_id join leave_types lt on lt.id=r.leave_type_id
        where e.company_id=$1 and r.status='pending' and e.user_id is distinct from $5::uuid and (($2::boolean or e.branch_id = any($3::uuid[])) or ($4::uuid is not null and e.manager_id=$4))
        order by r.start_date`, [u.companyId, sc.company, sc.branchIds, me?.id ?? null, u.id])).rows;
  }

  async calendar(u: AuthUser, from: string, to: string) {
    const sc = await this.access.authz.scopeFor(u.id, 'hr.roster.read');
    if (!this.access.authz.has(sc)) await this.access.authz.assertAny(u.id, 'hr.roster.read');
    return (await this.db.query(
      `select e.id as employee_id, e.full_name, lt.name as type, r.start_date::text, r.end_date::text from leave_requests r join employees e on e.id=r.employee_id join leave_types lt on lt.id=r.leave_type_id
        where e.company_id=$1 and r.status='approved' and r.start_date <= $5 and r.end_date >= $4 and ($2::boolean or e.branch_id = any($3::uuid[])) order by r.start_date`, [u.companyId, sc.company, sc.branchIds, from, to])).rows;
  }
}
