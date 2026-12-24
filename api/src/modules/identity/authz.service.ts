import { Inject, Injectable } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { PermissionDenied } from '../../common/errors';

export interface Scope { company: boolean; branchIds: string[]; departmentIds: string[] }
export interface Target { branchId?: string | null; departmentId?: string | null }

@Injectable()
export class AuthzService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async scopeFor(userId: string, permission: string, q: Queryable = this.db): Promise<Scope> {
    const r = await q.query<{ scope_type: string; scope_id: string | null }>(
      `select ur.scope_type, ur.scope_id
         from user_roles ur
         join role_permissions rp on rp.role_id = ur.role_id
         join users u on u.id = ur.user_id
        where ur.user_id = $1 and rp.permission_code = $2 and u.status = 'active'`,
      [userId, permission],
    );
    const s: Scope = { company: false, branchIds: [], departmentIds: [] };
    for (const row of r.rows) {
      if (row.scope_type === 'company') s.company = true;
      else if (row.scope_type === 'branch') s.branchIds.push(row.scope_id!);
      else s.departmentIds.push(row.scope_id!);
    }
    return s;
  }

  has(s: Scope) { return s.company || s.branchIds.length > 0 || s.departmentIds.length > 0; }

  allows(s: Scope, t: Target = {}) {
    if (s.company) return true;
    if (t.branchId && s.branchIds.includes(t.branchId)) return true;
    if (t.departmentId && s.departmentIds.includes(t.departmentId)) return true;
    return false;
  }

  /** With a target: the scope must cover it. Without a target: company-wide scope is required. */
  async assert(userId: string, permission: string, target: Target = {}, q: Queryable = this.db): Promise<Scope> {
    const s = await this.scopeFor(userId, permission, q);
    if (!this.allows(s, target)) throw new PermissionDenied(permission);
    return s;
  }

  /** Any scope is enough (used before data filtering). */
  async assertAny(userId: string, permission: string, q: Queryable = this.db): Promise<Scope> {
    const s = await this.scopeFor(userId, permission, q);
    if (!this.has(s)) throw new PermissionDenied(permission);
    return s;
  }
}
