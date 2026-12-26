import { BadRequestException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { Db, DB, Queryable } from '../../db/db';
import { normalizePhone } from '../../common/phone';
import { hashPassword, newToken, sha256 } from '../../common/password';
import { SMS, SmsPort } from '../messaging/sms.port';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from './authz.service';
import { AuthUser } from './auth.service';

const CODE_TTL_MIN = 10, CODE_MAX_ATTEMPTS = 5, RESEND_SECONDS = 60, LINK_TTL_HOURS = 24;
const minLength = (type: string) => (type === 'customer' ? 8 : 12);

/**
 * "Forgot password", two ways:
 * - Customers, merchants and drivers: a 6-digit code sent by SMS to the phone on the account. Staff are excluded because they sign in
 *   with a two-step code; an SMS alone must not be enough to take over a staff account.
 * - Staff: an administrator with the account-recovery permission issues a single-use link (valid 24 hours) and hands it over in person.
 *   The administrator never sees or sets the new password.
 * Either way: every session is ended, the lock-out counter is cleared, and the change is recorded.
 */
@Injectable()
export class PasswordResetService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(SMS) private readonly sms: SmsPort, private readonly audit: AuditService, private readonly authz: AuthzService) {}

  /** Always answers the same, whether or not the number belongs to an account, so nobody can probe which numbers are registered. */
  async requestCode(rawPhone: string) {
    const phone = normalizePhone(rawPhone);
    if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    const u = (await this.db.query(`select id from users where phone=$1 and user_type <> 'staff' and status='active'`, [phone])).rows[0];
    if (!u) return { ok: true };
    const last = (await this.db.query(`select created_at from phone_otps where phone=$1 and purpose='reset' order by created_at desc limit 1`, [phone])).rows[0];
    if (last && Date.now() - new Date(last.created_at).getTime() < RESEND_SECONDS * 1000) throw new BadRequestException({ code: 'otp_too_soon' });
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.db.query(`insert into phone_otps(phone, code_hash, expires_at, purpose) values ($1,$2, now() + ($3 || ' minutes')::interval, 'reset')`, [phone, sha256(`reset:${phone}:${code}`), String(CODE_TTL_MIN)]);
    await this.sms.send(phone, `MISSOUBLIN: ${code} (password reset / إعادة كلمة السر)`);
    return { ok: true };
  }

  async resetWithCode(rawPhone: string, code: string, password: string, ip?: string) {
    const phone = normalizePhone(rawPhone);
    if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    const r = await this.db.tx(async q => {
      const o = (await q.query(`select * from phone_otps where phone=$1 and purpose='reset' and consumed_at is null order by created_at desc limit 1 for update`, [phone])).rows[0];
      if (!o || new Date(o.expires_at) < new Date() || o.attempts >= CODE_MAX_ATTEMPTS) return { ok: false as const };
      if (o.code_hash !== sha256(`reset:${phone}:${code}`)) { await q.query('update phone_otps set attempts = attempts + 1 where id=$1', [o.id]); return { ok: false as const }; }
      const u = (await q.query(`select id, company_id, email, user_type from users where phone=$1 and user_type <> 'staff' and status='active' for update`, [phone])).rows[0];
      if (!u) return { ok: false as const };
      if (password.length < minLength(u.user_type)) throw new BadRequestException({ code: u.user_type === 'customer' ? 'weak_password_customer' : 'weak_password' });
      await q.query('update phone_otps set consumed_at = now() where id=$1', [o.id]);
      await q.query('update users set phone_verified_at = coalesce(phone_verified_at, now()) where id=$1', [u.id]); // the code reached this phone
      await this.apply(q, u, password, ip, 'password_reset_by_sms');
      return { ok: true as const };
    });
    if (!r.ok) throw new UnauthorizedException({ code: 'invalid_otp' });
    return { ok: true };
  }

  /** Staff only. The link token is returned once; only its hash is kept. */
  async issueLink(actor: AuthUser, userId: string, reason: string) {
    await this.authz.assert(actor.id, 'identity.mfa.reset');
    if (userId === actor.id) throw new BadRequestException({ code: 'cannot_change_own_status' });
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const u = (await q.query(`select id, user_type, status from users where id=$1 and company_id=$2`, [userId, actor.companyId])).rows[0];
      if (!u) throw new NotFoundException({ code: 'user_not_found' });
      if (u.user_type !== 'staff') throw new BadRequestException({ code: 'reset_by_sms_only' });
      if (u.status !== 'active') throw new BadRequestException({ code: 'user_not_active' });
      await q.query('update password_reset_tokens set used_at = now() where user_id=$1 and used_at is null', [userId]); // one live link at a time
      const token = newToken();
      const row = (await q.query(`insert into password_reset_tokens(user_id, token_hash, expires_at, created_by) values ($1,$2, now() + ($3 || ' hours')::interval, $4) returning expires_at`, [userId, sha256(token), String(LINK_TTL_HOURS), actor.id])).rows[0];
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'password.reset_link_issued', entityType: 'user', entityId: userId, reason: reason.trim() });
      return { token, expiresAt: row.expires_at };
    });
  }

  async resetWithLink(token: string, password: string, ip?: string) {
    const r = await this.db.tx(async q => {
      const t = (await q.query(`select * from password_reset_tokens where token_hash=$1 for update`, [sha256(token)])).rows[0];
      if (!t || t.used_at || new Date(t.expires_at) < new Date()) return false;
      const u = (await q.query(`select id, company_id, email, user_type from users where id=$1 and status='active' for update`, [t.user_id])).rows[0];
      if (!u) return false;
      if (password.length < minLength(u.user_type)) throw new BadRequestException({ code: 'weak_password' });
      await q.query('update password_reset_tokens set used_at = now() where id=$1', [t.id]);
      await this.apply(q, u, password, ip, 'password_reset_by_link');
      return true;
    });
    if (!r) throw new UnauthorizedException({ code: 'reset_link_invalid' });
    return { ok: true };
  }

  private async apply(q: Queryable, u: { id: string; company_id: string; email: string | null }, password: string, ip: string | undefined, event: string) {
    await q.query('update users set password_hash=$2, failed_attempts=0, locked_until=null where id=$1', [u.id, await hashPassword(password)]);
    await q.query('update sessions set revoked_at = now() where user_id=$1 and revoked_at is null', [u.id]);
    await q.query('insert into auth_events(user_id,email,event,ip) values ($1,$2,$3,$4)', [u.id, u.email, event, ip ?? null]);
  }
}
