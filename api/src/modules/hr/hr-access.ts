import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

export type Emp = { id: string; company_id: string; user_id: string | null; branch_id: string | null; manager_id: string | null; status: string; full_name: string; hire_date: string };

/** Who may act on whose HR data: permission within the employee's branch, or being the employee's line manager. */
@Injectable()
export class HrAccess {
  constructor(@Inject(DB) readonly db: Db, readonly authz: AuthzService) {}

  async load(q: Queryable, companyId: string, id: string, lock = false): Promise<Emp> {
    const e = (await q.query(`select * from employees where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, companyId])).rows[0];
    if (!e) throw new NotFoundException({ code: 'employee_not_found' });
    return e;
  }

  async forUser(q: Queryable, userId: string): Promise<Emp | null> {
    return (await q.query('select * from employees where user_id=$1', [userId])).rows[0] ?? null;
  }

  async selfOrThrow(q: Queryable, u: AuthUser): Promise<Emp> {
    const e = await this.forUser(q, u.id);
    if (!e) throw new ForbiddenException({ code: 'no_employee_profile' });
    return e;
  }

  async isLineManager(q: Queryable, actorId: string, emp: Emp): Promise<boolean> {
    if (!emp.manager_id) return false;
    const m = (await q.query('select user_id from employees where id=$1', [emp.manager_id])).rows[0];
    return !!m && m.user_id === actorId;
  }

  /** True when the permission covers the employee's branch (company scope covers everyone). */
  async has(q: Queryable, actor: AuthUser, permission: string, emp: Emp): Promise<boolean> {
    return this.authz.allows(await this.authz.scopeFor(actor.id, permission, q), { branchId: emp.branch_id });
  }

  async assert(q: Queryable, actor: AuthUser, permission: string, emp: Emp) {
    await this.authz.assert(actor.id, permission, { branchId: emp.branch_id }, q);
  }

  /** Line managers may act on their own reports; everyone else needs the permission. Nobody approves their own request. */
  async assertManagerOr(q: Queryable, actor: AuthUser, permission: string, emp: Emp) {
    if (emp.user_id === actor.id) throw new ForbiddenException({ code: 'separation_of_duties' });
    if (await this.isLineManager(q, actor.id, emp)) return;
    await this.assert(q, actor, permission, emp);
  }
}
