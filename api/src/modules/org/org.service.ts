import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

@Injectable()
export class OrgService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  async createBranch(actor: AuthUser, d: { code: string; name: string }) {
    await this.authz.assert(actor.id, 'org.branches.manage');
    return this.db.tx(async q => {
      const r = await q.query(
        'insert into branches(company_id, code, name) values ($1,$2,$3) returning *', [actor.companyId, d.code, d.name]
      ).catch(e => { if (String(e.message).includes('unique') || e.code === '23505') throw new BadRequestException({ code: 'duplicate_branch_code' }); throw e; });
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'branch.create', entityType: 'branch', entityId: r.rows[0].id, after: r.rows[0] });
      return r.rows[0];
    });
  }

  async listBranches(actor: AuthUser) {
    const s = await this.authz.assertAny(actor.id, 'org.branches.read');
    const r = await this.db.query(
      `select * from branches where company_id = $1 and ($2::boolean or id = any($3::uuid[])) order by is_hq desc, name`,
      [actor.companyId, s.company, s.branchIds]);
    return r.rows;
  }

  async createDepartment(actor: AuthUser, d: { name: string; branchId?: string }) {
    await this.authz.assert(actor.id, 'org.departments.manage', { branchId: d.branchId });
    if (d.branchId) {
      const b = await this.db.query('select 1 from branches where id = $1 and company_id = $2', [d.branchId, actor.companyId]);
      if (!b.rowCount) throw new BadRequestException({ code: 'unknown_branch' });
    }
    return this.db.tx(async q => {
      const r = await q.query('insert into departments(company_id, branch_id, name) values ($1,$2,$3) returning *',
        [actor.companyId, d.branchId ?? null, d.name]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'department.create', entityType: 'department', entityId: r.rows[0].id, after: r.rows[0] });
      return r.rows[0];
    });
  }

  async listDepartments(actor: AuthUser) {
    const s = await this.authz.assertAny(actor.id, 'org.departments.read');
    const r = await this.db.query(
      `select * from departments where company_id = $1
         and ($2::boolean or branch_id = any($3::uuid[]) or id = any($4::uuid[])) order by name`,
      [actor.companyId, s.company, s.branchIds, s.departmentIds]);
    return r.rows;
  }
}
