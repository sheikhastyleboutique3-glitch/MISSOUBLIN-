import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../identity/auth.service';
import { EmployeesService } from './employees.service';
import { HrAccess } from './hr-access';

export const CONTRACT = 'contract_activation';
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const prev = (d: string) => new Date(day(d).getTime() - 86400000).toISOString().slice(0, 10);

/** Contracts hold the salary: drafted by HR, activated only after another person approves. */
@Injectable()
export class ContractsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly access: HrAccess, private readonly audit: AuditService,
    private readonly approvals: ApprovalsService, private readonly employees: EmployeesService) {}

  onModuleInit() {
    this.approvals.register(CONTRACT, async (q, req) => {
      const c = (await q.query(`select * from employment_contracts where id=$1 and status='pending_approval' for update`, [(req.payload as any).contractId])).rows[0];
      if (!c) throw new Error('contract is no longer pending');
      const e = (await q.query('select status from employees where id=$1 for update', [c.employee_id])).rows[0];
      if (e.status === 'terminated') throw new Error('employee is terminated');
      // The new contract replaces the current one the day before it starts.
      await q.query(`update employment_contracts set status='ended', end_date = least(coalesce(end_date, $2::date), $2::date) where employee_id=$1 and status='active'`, [c.employee_id, prev(String(c.start_date).slice(0, 10))]);
      await q.query(`update employment_contracts set status='active' where id=$1`, [c.id]);
      await this.employees.event(q, c.employee_id, 'contract_activated', { contractId: c.id, type: c.type, startDate: c.start_date }, req.reason, req.requested_by); // salary is not copied into the event
    }, async (q, req) => { await q.query(`update employment_contracts set status='rejected' where id=$1`, [(req.payload as any).contractId]); });
  }

  async draft(u: AuthUser, employeeId: string, d: { type: string; startDate: string; endDate?: string; baseSalary: number; weeklyHours?: number; notes?: string; items?: { code: string; label: string; kind: 'earning' | 'deduction'; amount: number }[] }) {
    return this.db.tx(async q => {
      const e = await this.access.load(q, u.companyId, employeeId, true); await this.access.assert(q, u, 'hr.contracts.manage', e);
      if (e.status === 'terminated') throw new ConflictException({ code: 'employee_terminated' });
      if (d.type === 'fixed_term' && !d.endDate) throw new BadRequestException({ code: 'end_date_required' });
      if (d.endDate && d.endDate < d.startDate) throw new BadRequestException({ code: 'invalid_date' });
      const c = (await q.query(
        `insert into employment_contracts(employee_id,type,start_date,end_date,base_salary,weekly_hours,notes,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
        [employeeId, d.type, d.startDate, d.endDate ?? null, d.baseSalary, d.weeklyHours ?? null, d.notes ?? null, u.id])).rows[0];
      for (const i of d.items ?? []) {
        try { await q.query('insert into contract_items(contract_id,code,label,kind,amount) values ($1,$2,$3,$4,$5)', [c.id, i.code, i.label, i.kind, i.amount]); }
        catch (err: any) { if (err.code === '23505' || String(err.message).includes('unique')) throw new BadRequestException({ code: 'duplicate_item_code' }); throw err; }
      }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'contract.drafted', entityType: 'contract', entityId: c.id, after: { employeeId, type: d.type, startDate: d.startDate } });
      return c;
    });
  }

  async submit(u: AuthUser, contractId: string) {
    return this.db.tx(async q => {
      const c = (await q.query(`select c.*, e.company_id from employment_contracts c join employees e on e.id=c.employee_id where c.id=$1 for update of c`, [contractId])).rows[0];
      if (!c || c.company_id !== u.companyId) throw new NotFoundException({ code: 'contract_not_found' });
      const e = await this.access.load(q, u.companyId, c.employee_id); await this.access.assert(q, u, 'hr.contracts.manage', e);
      if (c.status !== 'draft') throw new ConflictException({ code: 'contract_not_draft' });
      const req = await this.approvals.request(q, u, CONTRACT, { contractId, employeeId: c.employee_id }, { amount: Number(c.base_salary), reason: `Contract ${c.type} starting ${String(c.start_date).slice(0, 10)}`, branchId: e.branch_id });
      await q.query(`update employment_contracts set status='pending_approval', approval_id=$2 where id=$1`, [contractId, req.id]);
      return { contractId, approvalId: req.id };
    });
  }

  async forEmployee(u: AuthUser, employeeId: string) {
    const e = await this.access.load(this.db, u.companyId, employeeId); await this.access.assert(this.db, u, 'hr.contracts.read', e);
    const rows = (await this.db.query('select * from employment_contracts where employee_id=$1 order by start_date desc', [employeeId])).rows;
    for (const r of rows) r.items = (await this.db.query('select code,label,kind,amount::text from contract_items where contract_id=$1 order by code', [r.id])).rows;
    await this.db.tx(q => this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'contract.viewed', entityType: 'employee', entityId: employeeId })); // salary data access is logged
    return rows;
  }

  async mine(u: AuthUser) {
    const e = await this.access.selfOrThrow(this.db, u);
    const c = (await this.db.query(`select * from employment_contracts where employee_id=$1 and status='active'`, [e.id])).rows[0] ?? null;
    if (c) c.items = (await this.db.query('select code,label,kind,amount::text from contract_items where contract_id=$1 order by code', [c.id])).rows;
    return { contract: c };
  }

  /** Active contracts ending soon, so HR can renew or let them lapse deliberately. */
  async expiring(u: AuthUser, days: number) {
    const s = await this.access.authz.assertAny(u.id, 'hr.contracts.read');
    return (await this.db.query(
      `select c.id, c.employee_id, e.full_name, c.type, c.end_date, (c.end_date < current_date) as expired from employment_contracts c join employees e on e.id=c.employee_id
        where e.company_id=$1 and c.status='active' and c.end_date is not null and c.end_date <= current_date + $4::int and ($2::boolean or e.branch_id = any($3::uuid[])) order by c.end_date`,
      [u.companyId, s.company, s.branchIds, days])).rows;
  }
}
