import { BadRequestException, Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuthzService } from './authz.service';
import { AuthUser } from './auth.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';

export const ROLE_ASSIGNMENT = 'role_assignment';

/** Role changes never apply directly: they are requested, approved by someone else, then executed. */
@Injectable()
export class RolesService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService,
    private readonly approvals: ApprovalsService, private readonly audit: AuditService) {}

  onModuleInit() {
    this.approvals.register(ROLE_ASSIGNMENT, async (q, req) => {
      const p = req.payload as { userId: string; roleId: string; scopeType: string; scopeId: string | null };
      await this.apply(q, req, p);
    });
  }

  private async apply(q: Queryable, req: { id: string; company_id: string; requested_by: string }, p: { userId: string; roleId: string; scopeType: string; scopeId: string | null }) {
    const ok = await q.query('select 1 from users u, roles r where u.id=$1 and r.id=$2 and u.company_id=$3 and r.company_id=$3 and u.status=\'active\'', [p.userId, p.roleId, req.company_id]);
    if (!ok.rowCount) throw new Error('user or role no longer valid');
    await q.query('insert into user_roles(user_id, role_id, scope_type, scope_id, granted_by) values ($1,$2,$3,$4,$5)',
      [p.userId, p.roleId, p.scopeType, p.scopeId, req.requested_by]);
    await this.audit.log(q, { companyId: req.company_id, actorId: req.requested_by, action: 'role.assigned', entityType: 'user', entityId: p.userId, after: p, approvalId: req.id });
  }

  /** The roles that exist, with what each one allows, so a role can be chosen knowingly. */
  async list(actor: AuthUser) {
    await this.authz.assertAny(actor.id, 'identity.roles.request');
    return (await this.db.query(
      `select r.code, r.name, coalesce(array_agg(rp.permission_code order by rp.permission_code) filter (where rp.permission_code is not null), '{}') as permissions
         from roles r left join role_permissions rp on rp.role_id = r.id where r.company_id = $1 group by r.id order by r.name`, [actor.companyId])).rows;
  }

  async requestAssignment(actor: AuthUser, d: { userId: string; roleCode: string; scopeType: 'company' | 'branch' | 'department'; scopeId?: string; reason: string }) {
    // The requester must hold the request permission over the target scope (a branch manager only for their branch).
    await this.authz.assert(actor.id, 'identity.roles.request', d.scopeType === 'branch' ? { branchId: d.scopeId } : d.scopeType === 'department' ? { departmentId: d.scopeId } : {});
    const role = (await this.db.query('select id from roles where company_id=$1 and code=$2', [actor.companyId, d.roleCode])).rows[0];
    const user = (await this.db.query('select id from users where id=$1 and company_id=$2', [d.userId, actor.companyId])).rows[0];
    if (!role || !user) throw new BadRequestException({ code: 'unknown_user_or_role' });
    if ((d.scopeType === 'company') !== !d.scopeId) throw new BadRequestException({ code: 'invalid_scope' });
    return this.db.tx(q => this.approvals.request(q, actor, ROLE_ASSIGNMENT,
      { userId: d.userId, roleId: role.id, roleCode: d.roleCode, scopeType: d.scopeType, scopeId: d.scopeId ?? null }, { reason: d.reason }));
  }
}
