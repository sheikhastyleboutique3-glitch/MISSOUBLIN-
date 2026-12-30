import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { Cipher } from '../../common/crypto';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../identity/auth.service';
import { HrAccess, Emp } from './hr-access';

export const TRANSFER = 'employee_transfer';
export const TERMINATION = 'employee_termination';
const mask = (v: string | null) => (v ? `••••${v.slice(-4)}` : null);
const dup = (e: any) => e.code === '23505' || String(e.message).includes('unique') || String(e.message).includes('duplicate');

@Injectable()
export class EmployeesService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, @Inject('CIPHER') private readonly cipher: Cipher, private readonly access: HrAccess,
    private readonly audit: AuditService, private readonly approvals: ApprovalsService) {}

  onModuleInit() {
    this.approvals.register(TRANSFER, async (q, req) => {
      const p = req.payload as { employeeId: string; branchId?: string | null; departmentId?: string | null; jobPositionId?: string | null; managerId?: string | null };
      const e = await this.access.load(q, req.company_id, p.employeeId, true);
      if (e.status === 'terminated') throw new Error('employee already terminated');
      const before = (await q.query('select branch_id, department_id, job_position_id, manager_id from employees where id=$1', [p.employeeId])).rows[0];
      await q.query(`update employees set branch_id = case when $2::boolean then $3::uuid else branch_id end, department_id = case when $4::boolean then $5::uuid else department_id end,
                       job_position_id = case when $6::boolean then $7::uuid else job_position_id end, manager_id = case when $8::boolean then $9::uuid else manager_id end where id=$1`,
        [p.employeeId, 'branchId' in p, p.branchId ?? null, 'departmentId' in p, p.departmentId ?? null, 'jobPositionId' in p, p.jobPositionId ?? null, 'managerId' in p, p.managerId ?? null]);
      await this.event(q, p.employeeId, 'branchId' in p || 'departmentId' in p ? 'transferred' : 'promoted', { before, change: p }, req.reason, req.requested_by);
    });
    this.approvals.register(TERMINATION, async (q, req) => {
      const p = req.payload as { employeeId: string; endDate: string };
      const e = await this.access.load(q, req.company_id, p.employeeId, true);
      if (e.status === 'terminated') throw new Error('employee already terminated');
      await q.query(`update employees set status='terminated', end_date=$2 where id=$1`, [p.employeeId, p.endDate]);
      await q.query(`update employment_contracts set status='ended', end_date = least(coalesce(end_date, $2::date), $2::date) where employee_id=$1 and status='active'`, [p.employeeId, p.endDate]);
      if (e.user_id) { // a terminated employee loses access immediately
        await q.query(`update users set status='suspended' where id=$1`, [e.user_id]);
        await q.query('update sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [e.user_id]);
      }
      for (const title of ['Return company equipment', 'Revoke system access', 'Final payroll review']) await q.query(`insert into hr_tasks(employee_id,kind,title) values ($1,'offboarding',$2)`, [p.employeeId, title]);
      await this.event(q, p.employeeId, 'terminated', { endDate: p.endDate }, req.reason, req.requested_by);
    });
  }

  async event(q: Queryable, employeeId: string, kind: string, detail: unknown, reason: string | null | undefined, actorId: string | null) {
    await q.query('insert into employee_events(employee_id,kind,detail,reason,actor_id) values ($1,$2,$3,$4,$5)', [employeeId, kind, JSON.stringify(detail), reason ?? null, actorId]);
  }

  private async checkRefs(q: Queryable, companyId: string, d: { branchId?: string | null; departmentId?: string | null; jobPositionId?: string | null; managerId?: string | null }) {
    const chk = async (table: string, id?: string | null, code = 'unknown_reference') => { if (id && !(await q.query(`select 1 from ${table} where id=$1 and company_id=$2`, [id, companyId])).rowCount) throw new BadRequestException({ code }); };
    await chk('branches', d.branchId); await chk('departments', d.departmentId); await chk('job_positions', d.jobPositionId); await chk('employees', d.managerId);
  }

  /** Used by the HR endpoints and by recruitment when a candidate is hired. */
  async createIn(q: Queryable, companyId: string, actorId: string, d: { fullName: string; nationalId?: string; bankAccount?: string; phone?: string; email?: string; birthDate?: string; hireDate: string; branchId?: string; departmentId?: string; jobPositionId?: string; managerId?: string; userId?: string }) {
    await this.checkRefs(q, companyId, d);
    if (d.userId && !(await q.query(`select 1 from users where id=$1 and company_id=$2 and user_type='staff'`, [d.userId, companyId])).rowCount) throw new BadRequestException({ code: 'unknown_reference' });
    const no = `EMP-${String((await q.query(`select nextval('employee_no_seq') as n`)).rows[0].n).padStart(5, '0')}`;
    let e;
    try {
      e = (await q.query(
        `insert into employees(company_id,employee_no,user_id,full_name,national_id_enc,bank_account_enc,phone,email,birth_date,hire_date,branch_id,department_id,job_position_id,manager_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id, employee_no, full_name, status, hire_date, branch_id`,
        [companyId, no, d.userId ?? null, d.fullName, d.nationalId ? this.cipher.encrypt(d.nationalId) : null, d.bankAccount ? this.cipher.encrypt(d.bankAccount) : null,
          d.phone ?? null, d.email ?? null, d.birthDate ?? null, d.hireDate, d.branchId ?? null, d.departmentId ?? null, d.jobPositionId ?? null, d.managerId ?? null])).rows[0];
    } catch (err) { if (dup(err)) throw new ConflictException({ code: 'user_already_linked' }); throw err; }
    await this.event(q, e.id, 'hired', { hireDate: d.hireDate }, null, actorId);
    await this.audit.log(q, { companyId, actorId, action: 'employee.created', entityType: 'employee', entityId: e.id, after: { employeeNo: no } }); // personal data is not copied into the audit log
    return e;
  }

  async create(u: AuthUser, d: Parameters<EmployeesService['createIn']>[3]) {
    await this.access.authz.assert(u.id, 'hr.employees.manage', { branchId: d.branchId ?? null });
    return this.db.tx(q => this.createIn(q, u.companyId, u.id, d));
  }

  async createPosition(u: AuthUser, d: { title: string; departmentId?: string }) {
    await this.access.authz.assert(u.id, 'hr.employees.manage');
    try { return (await this.db.query('insert into job_positions(company_id,title,department_id) values ($1,$2,$3) returning *', [u.companyId, d.title, d.departmentId ?? null])).rows[0]; }
    catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_position' }); throw e; }
  }

  /** Job titles for pickers. Anyone who may see the roster may see the list of titles (no people or salaries in it). */
  async listPositions(u: AuthUser) {
    await this.access.authz.assertAny(u.id, 'hr.roster.read');
    return (await this.db.query('select id, title, department_id from job_positions where company_id=$1 order by title', [u.companyId])).rows;
  }

  // ---- reading: full records need hr.employees.read in the branch; the roster needs only hr.roster.read ----
  async list(u: AuthUser, f: { q?: string; status?: string; branchId?: string }) {
    const full = await this.access.authz.scopeFor(u.id, 'hr.employees.read');
    const roster = await this.access.authz.scopeFor(u.id, 'hr.roster.read');
    const sc = this.access.authz.has(full) ? full : roster;
    if (!this.access.authz.has(sc)) await this.access.authz.assertAny(u.id, 'hr.roster.read');
    const like = f.q ? `%${f.q.replace(/[\\%_]/g, m => '\\' + m)}%` : null;
    const rows = (await this.db.query(
      `select e.id, e.employee_no, e.full_name, e.status, e.branch_id, e.department_id, e.job_position_id, p.title as position, e.hire_date, e.manager_id, e.user_id, e.phone, e.email
         from employees e left join job_positions p on p.id=e.job_position_id
        where e.company_id=$1 and ($2::boolean or e.branch_id = any($3::uuid[])) and ($4::text is null or e.status=$4) and ($5::uuid is null or e.branch_id=$5)
          and ($6::text is null or e.full_name ilike $6 escape '\\' or e.employee_no ilike $6 escape '\\') order by e.full_name ${pageSql(500)}`,
      [u.companyId, sc.company, sc.branchIds, f.status ?? null, f.branchId ?? null, like])).rows;
    if (this.access.authz.has(full)) return rows;
    return rows.map((r: any) => ({ id: r.id, employee_no: r.employee_no, full_name: r.full_name, position: r.position, department_id: r.department_id, branch_id: r.branch_id })); // roster view: no contact details, dates or status
  }

  async get(u: AuthUser, id: string) {
    const e: any = await this.access.load(this.db, u.companyId, id);
    await this.access.assert(this.db, u, 'hr.employees.read', e);
    const raw = (await this.db.query('select national_id_enc, bank_account_enc from employees where id=$1', [id])).rows[0];
    const sensitive = await this.access.has(this.db, u, 'hr.employees.sensitive', e);
    const nid = raw.national_id_enc ? this.cipher.decrypt(raw.national_id_enc) : null; const bank = raw.bank_account_enc ? this.cipher.decrypt(raw.bank_account_enc) : null;
    if (sensitive && (nid || bank)) await this.db.tx(q => this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'employee.sensitive_viewed', entityType: 'employee', entityId: id }));
    const { national_id_enc, bank_account_enc, ...pub } = e; void national_id_enc; void bank_account_enc;
    const tasks = (await this.db.query('select id, kind, title, done_at from hr_tasks where employee_id=$1 order by created_at', [id])).rows;
    return { ...pub, national_id: sensitive ? nid : mask(nid), bank_account: sensitive ? bank : mask(bank), tasks };
  }

  async update(u: AuthUser, id: string, d: { fullName?: string; phone?: string; email?: string; nationalId?: string; bankAccount?: string; birthDate?: string }) {
    return this.db.tx(async q => {
      const e = await this.access.load(q, u.companyId, id, true); await this.access.assert(q, u, 'hr.employees.manage', e);
      if (e.status === 'terminated') throw new ConflictException({ code: 'employee_terminated' });
      if ((d.nationalId !== undefined || d.bankAccount !== undefined)) await this.access.assert(q, u, 'hr.employees.sensitive', e);
      await q.query(`update employees set full_name=coalesce($2,full_name), phone=coalesce($3,phone), email=coalesce($4,email), birth_date=coalesce($5,birth_date),
                       national_id_enc=coalesce($6,national_id_enc), bank_account_enc=coalesce($7,bank_account_enc) where id=$1`,
        [id, d.fullName ?? null, d.phone ?? null, d.email ?? null, d.birthDate ?? null, d.nationalId ? this.cipher.encrypt(d.nationalId) : null, d.bankAccount ? this.cipher.encrypt(d.bankAccount) : null]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'employee.updated', entityType: 'employee', entityId: id, after: { fields: Object.keys(d) } });
      return { id };
    });
  }

  async addTask(u: AuthUser, id: string, kind: 'onboarding' | 'offboarding', title: string) {
    const e = await this.access.load(this.db, u.companyId, id); await this.access.assert(this.db, u, 'hr.employees.manage', e);
    return (await this.db.query('insert into hr_tasks(employee_id,kind,title) values ($1,$2,$3) returning *', [id, kind, title])).rows[0];
  }
  async completeTask(u: AuthUser, taskId: string) {
    const t = (await this.db.query('select t.*, e.company_id from hr_tasks t join employees e on e.id=t.employee_id where t.id=$1', [taskId])).rows[0];
    if (!t || t.company_id !== u.companyId) throw new NotFoundException({ code: 'task_not_found' });
    const e = await this.access.load(this.db, u.companyId, t.employee_id); await this.access.assert(this.db, u, 'hr.employees.manage', e);
    await this.db.query('update hr_tasks set done_at=coalesce(done_at, now()), done_by=$2 where id=$1', [taskId, u.id]);
    return { id: taskId, done: true };
  }

  /** Becomes active only with a signed-off contract and a finished onboarding checklist. */
  async activate(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const e = await this.access.load(q, u.companyId, id, true); await this.access.assert(q, u, 'hr.employees.manage', e);
      if (e.status !== 'onboarding') throw new ConflictException({ code: 'not_onboarding' });
      if (!(await q.query(`select 1 from employment_contracts where employee_id=$1 and status='active'`, [id])).rowCount) throw new ConflictException({ code: 'no_active_contract' });
      if ((await q.query(`select 1 from hr_tasks where employee_id=$1 and kind='onboarding' and done_at is null`, [id])).rowCount) throw new ConflictException({ code: 'onboarding_incomplete' });
      await q.query(`update employees set status='active' where id=$1`, [id]);
      await this.event(q, id, 'activated', {}, null, u.id);
      return { id, status: 'active' };
    });
  }

  private async anyChangeIsValid(q: Queryable, companyId: string, id: string, d: { managerId?: string | null }) {
    if (d.managerId) { // no management loops
      let cur: string | null = d.managerId; let guard = 0;
      while (cur && guard++ < 50) { if (cur === id) throw new BadRequestException({ code: 'management_loop' }); cur = (await q.query('select manager_id from employees where id=$1', [cur])).rows[0]?.manager_id ?? null; }
    }
  }

  async requestTransfer(u: AuthUser, id: string, d: { branchId?: string | null; departmentId?: string | null; jobPositionId?: string | null; managerId?: string | null; reason: string }) {
    return this.db.tx(async q => {
      const e = await this.access.load(q, u.companyId, id, true); await this.access.assert(q, u, 'hr.employees.manage', e);
      if (e.status === 'terminated') throw new ConflictException({ code: 'employee_terminated' });
      const change: Record<string, unknown> = { employeeId: id };
      // DTO class fields exist as `undefined` on every instance, so absence means undefined (null clears a value)
      for (const k of ['branchId', 'departmentId', 'jobPositionId', 'managerId'] as const) if (d[k] !== undefined) change[k] = d[k];
      if (Object.keys(change).length === 1) throw new BadRequestException({ code: 'nothing_to_change' });
      await this.checkRefs(q, u.companyId, d); await this.anyChangeIsValid(q, u.companyId, id, d);
      if (d.branchId !== undefined) await this.access.authz.assert(u.id, 'hr.employees.manage', { branchId: d.branchId }, q); // must also manage the destination
      return this.approvals.request(q, u, TRANSFER, change, { reason: d.reason, branchId: e.branch_id });
    });
  }

  async requestTermination(u: AuthUser, id: string, d: { endDate: string; reason: string }) {
    return this.db.tx(async q => {
      const e = await this.access.load(q, u.companyId, id, true); await this.access.assert(q, u, 'hr.employees.manage', e);
      if (e.status === 'terminated') throw new ConflictException({ code: 'employee_terminated' });
      if (d.endDate < String(e.hire_date).slice(0, 10)) throw new BadRequestException({ code: 'invalid_date' });
      return this.approvals.request(q, u, TERMINATION, { employeeId: id, endDate: d.endDate }, { reason: d.reason, branchId: e.branch_id });
    });
  }

  async events(u: AuthUser, id: string) {
    const e = await this.access.load(this.db, u.companyId, id); await this.access.assert(this.db, u, 'hr.employees.read', e);
    return (await this.db.query('select kind, detail, reason, actor_id, created_at from employee_events where employee_id=$1 order by id', [id])).rows;
  }

  async me(u: AuthUser) {
    const e: any = await this.access.selfOrThrow(this.db, u);
    const raw = (await this.db.query('select national_id_enc from employees where id=$1', [e.id])).rows[0];
    const { national_id_enc, bank_account_enc, ...pub } = e; void national_id_enc; void bank_account_enc;
    return { ...pub, national_id: raw.national_id_enc ? mask(this.cipher.decrypt(raw.national_id_enc)) : null };
  }
}
