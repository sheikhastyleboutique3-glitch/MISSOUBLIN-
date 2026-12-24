import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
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

  async list(actor: AuthUser) {
    await this.authz.assertAny(actor.id, 'identity.users.read');
    return (await this.db.query(`select ${PUBLIC} from users where company_id = $1 order by full_name`, [actor.companyId])).rows;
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
