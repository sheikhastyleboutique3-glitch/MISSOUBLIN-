import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { hashPassword } from '../../common/password';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from './authz.service';
import { AuthUser } from './auth.service';

export const LANGUAGES = ['dz', 'ar', 'fr', 'en'] as const;
const PUBLIC = 'id, company_id, email, full_name, preferred_language, status, created_at';

@Injectable()
export class UsersService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  /**
   * Who the caller is and what they may do, for the user interface to decide which screens to show.
   * Showing a screen is a convenience only: every action is still checked on the server.
   */
  /** Colleagues' names for "owner", "auditee" and similar pickers: active staff of the same company, id and name only. Staff accounts only. */
  async directory(u: AuthUser) {
    if (u.type !== 'staff') throw new ForbiddenException({ code: 'wrong_account_type' });
    return (await this.db.query(`select id, full_name from users where company_id=$1 and user_type='staff' and status='active' order by full_name limit 2000`, [u.companyId])).rows;
  }

  async profile(u: AuthUser) {
    const me = (await this.db.query('select id, email, phone, full_name, preferred_language, user_type, status from users where id=$1', [u.id])).rows[0];
    const perms = (await this.db.query(
      `select rp.permission_code as code, ur.scope_type as scope, ur.scope_id from user_roles ur join role_permissions rp on rp.role_id = ur.role_id where ur.user_id=$1 order by 1`, [u.id])).rows;
    const roles = (await this.db.query(`select distinct r.code, r.name from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=$1 order by r.code`, [u.id])).rows;
    const mfa = ((await this.db.query('select 1 from mfa_factors where user_id=$1 and enabled', [u.id])).rowCount ?? 0) > 0;
    const scopes: Record<string, { company: boolean; branches: string[]; departments: string[] }> = {};
    for (const p of perms) {
      const s = (scopes[p.code] ??= { company: false, branches: [], departments: [] });
      if (p.scope === 'company') s.company = true; else if (p.scope === 'branch') s.branches.push(p.scope_id); else s.departments.push(p.scope_id);
    }
    return { id: me.id, email: me.email, phone: me.phone, fullName: me.full_name, language: me.preferred_language, type: me.user_type, mfaEnabled: mfa,
      roles: roles.map((r: any) => ({ code: r.code, name: r.name })), permissions: Object.keys(scopes).sort(), scopes };
  }

  async create(actor: AuthUser, d: { email: string; fullName: string; password: string; language?: string }) {
    await this.authz.assert(actor.id, 'identity.users.create');
    if (d.password.length < 12) throw new BadRequestException({ code: 'weak_password' });
    const hash = await hashPassword(d.password);
    return this.db.tx(async q => {
      let r;
      try {
        r = await q.query(
          `insert into users(company_id,email,full_name,password_hash,preferred_language) values ($1,$2,$3,$4,$5) returning ${PUBLIC}`,
          [actor.companyId, d.email.trim().toLowerCase(), d.fullName, hash, d.language ?? 'dz']);
      } catch (e: any) {
        if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'email_taken' });
        throw e;
      }
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'user.create', entityType: 'user', entityId: r.rows[0].id, after: r.rows[0] });
      return r.rows[0];
    });
  }

  /** Accounts with their current roles. `type` narrows to staff, customers, merchants or drivers (all when absent). */
  async list(actor: AuthUser, type?: string) {
    await this.authz.assertAny(actor.id, 'identity.users.read');
    if (type !== undefined && !['staff', 'customer', 'merchant', 'driver'].includes(type)) throw new BadRequestException({ code: 'invalid_user_type' });
    return (await this.db.query(
      `select u.id, u.company_id, u.email, u.full_name, u.preferred_language, u.status, u.created_at, u.user_type,
              coalesce((select json_agg(json_build_object('code', r.code, 'name', r.name, 'scopeType', ur.scope_type, 'scopeId', ur.scope_id) order by r.code)
                          from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id), '[]') as roles
         from users u where u.company_id = $1 and ($2::text is null or u.user_type = $2) order by u.full_name ${pageSql(1000)}`, [actor.companyId, type ?? null])).rows;
  }

  async setStatus(actor: AuthUser, userId: string, status: 'active' | 'suspended', reason: string) {
    await this.authz.assert(actor.id, 'identity.users.suspend');
    if (userId === actor.id) throw new BadRequestException({ code: 'cannot_change_own_status' });
    return this.db.tx(async q => {
      const before = (await q.query(`select ${PUBLIC} from users where id = $1 and company_id = $2 for update`, [userId, actor.companyId])).rows[0];
      if (!before) throw new NotFoundException({ code: 'user_not_found' });
      const after = (await q.query(`update users set status = $2 where id = $1 returning ${PUBLIC}`, [userId, status])).rows[0];
      if (status === 'suspended') await q.query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [userId]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: `user.${status}`, entityType: 'user', entityId: userId, before, after, reason });
      return after;
    });
  }

  async setOwnLanguage(actor: AuthUser, language: string) {
    if (!(LANGUAGES as readonly string[]).includes(language)) throw new BadRequestException({ code: 'unsupported_language' });
    await this.db.query('update users set preferred_language = $2 where id = $1', [actor.id, language]);
    return { language };
  }
}
