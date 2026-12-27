import { BadRequestException, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { Db, DB } from '../../db/db';
import { MfaService } from './mfa.service';
import { normalizePhone } from '../../common/phone';
import { hashPassword, newToken, sha256, verifyPassword } from '../../common/password';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;
const ACCESS_TTL_S = 15 * 60;
const REFRESH_TTL_DAYS = 30;

export interface AuthUser { id: string; companyId: string; language: string; type: 'staff' | 'customer' | 'merchant' | 'driver' }
export interface Tokens { accessToken: string; refreshToken: string; expiresIn: number }
export interface MfaChallenge { mfaRequired: true; mfaToken: string }
const MFA_TTL_S = 5 * 60;

@Injectable()
export class AuthService {
  constructor(@Inject(DB) private readonly db: Db, @Inject('JWT_SECRET') private readonly secret: string, private readonly mfa: MfaService) {
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be set and at least 32 characters');
  }

  private bad(): never { throw new UnauthorizedException({ code: 'invalid_credentials' }); }

  private async event(userId: string | null, email: string | null, event: string, ip?: string) {
    await this.db.query('insert into auth_events(user_id,email,event,ip) values ($1,$2,$3,$4)', [userId, email, event, ip ?? null]);
  }

  private sign(u: { id: string; company_id: string }, family: string) {
    return jwt.sign({ sub: u.id, cid: u.company_id, fam: family }, this.secret, { algorithm: 'HS256', expiresIn: ACCESS_TTL_S });
  }

  /** A new sign-in starts a family; a refresh continues the family of the session it replaces. */
  private async issue(u: { id: string; company_id: string }, ua?: string, family?: string): Promise<Tokens> {
    const refresh = newToken();
    const r = await this.db.query(
      `insert into sessions(user_id, refresh_hash, user_agent, expires_at, family_id) values ($1,$2,$3, now() + ($4 || ' days')::interval, coalesce($5::uuid, gen_random_uuid())) returning family_id`,
      [u.id, sha256(refresh), ua ?? null, String(REFRESH_TTL_DAYS), family ?? null],
    );
    return { accessToken: this.sign(u, r.rows[0].family_id), refreshToken: refresh, expiresIn: ACCESS_TTL_S };
  }

  async login(emailRaw: string, password: string, ip?: string, ua?: string): Promise<Tokens | MfaChallenge> {
    const email = emailRaw.trim().toLowerCase();
    const phone = normalizePhone(emailRaw);
    const r = await this.db.query('select * from users where email = $1 or ($2::text is not null and phone = $2)', [email, phone]);
    const u = r.rows[0];
    if (!u) { await hashPassword(password); await this.event(null, email, 'login_unknown', ip); this.bad(); }
    if (u.locked_until && new Date(u.locked_until) > new Date()) { await this.event(u.id, email, 'login_locked', ip); this.bad(); }
    const ok = await verifyPassword(password, u.password_hash);
    if (!ok) { await this.registerFailure(u, email, 'login_failed', ip); this.bad(); }
    if (u.status !== 'active') { await this.event(u.id, email, 'login_suspended', ip); this.bad(); }
    // Whoever knows the password but has not proved they own the phone gets no session (closes pre-registration takeover of someone else's number).
    if (u.user_type === 'customer' && !u.phone_verified_at) { await this.event(u.id, email, 'login_unverified_phone', ip); throw new ForbiddenException({ code: 'phone_not_verified' }); }
    if (await this.mfa.isEnabled(u.id)) {
      await this.event(u.id, email, 'login_mfa_challenge', ip);
      const mfaToken = jwt.sign({ sub: u.id, purpose: 'mfa' }, this.secret, { algorithm: 'HS256', expiresIn: MFA_TTL_S });
      return { mfaRequired: true, mfaToken };
    }
    await this.db.query('update users set failed_attempts = 0, locked_until = null where id = $1', [u.id]);
    await this.event(u.id, email, 'login_ok', ip);
    return this.issue(u, ua);
  }

  /** Wrong passwords and wrong second-factor codes share one counter and one lockout. */
  private async registerFailure(u: any, email: string, event: string, ip?: string) {
    // One atomic statement: parallel wrong guesses cannot all read the same counter and slip under the limit.
    const r = await this.db.query(
      `update users set failed_attempts = case when failed_attempts + 1 >= $2 then 0 else failed_attempts + 1 end,
                        locked_until = case when failed_attempts + 1 >= $2 then now() + ($3 || ' minutes')::interval else locked_until end
        where id = $1 returning (failed_attempts = 0 and locked_until > now()) as locked`,
      [u.id, MAX_FAILED_ATTEMPTS, String(LOCK_MINUTES)]);
    const lock = !!r.rows[0]?.locked;
    await this.event(u.id, email, lock ? 'account_locked' : event, ip);
  }

  async completeMfa(mfaToken: string, code: string, ip?: string, ua?: string): Promise<Tokens> {
    let p: jwt.JwtPayload;
    try { p = jwt.verify(mfaToken, this.secret, { algorithms: ['HS256'] }) as jwt.JwtPayload; } catch { this.bad(); }
    if (p.purpose !== 'mfa') this.bad();
    const u = (await this.db.query('select * from users where id = $1', [p.sub])).rows[0];
    if (!u || u.status !== 'active') this.bad();
    if (u.locked_until && new Date(u.locked_until) > new Date()) { await this.event(u.id, u.email, 'login_locked', ip); this.bad(); }
    if (!(await this.mfa.verifySecondFactor(u.id, code))) { await this.registerFailure(u, u.email, 'mfa_failed', ip); this.bad(); }
    await this.db.query('update users set failed_attempts = 0, locked_until = null where id = $1', [u.id]);
    await this.event(u.id, u.email, 'login_ok_mfa', ip);
    return this.issue(u, ua);
  }

  async refresh(refreshToken: string, ua?: string): Promise<Tokens> {
    const h = sha256(refreshToken);
    const r = await this.db.query(
      `select s.id, s.user_id, s.revoked_at, s.expires_at, s.family_id, u.company_id, u.status
         from sessions s join users u on u.id = s.user_id where s.refresh_hash = $1`, [h]);
    const s = r.rows[0];
    if (!s) this.bad();
    if (s.revoked_at) {
      // A rotated token was presented again: assume theft and kill every session of this user.
      await this.db.query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [s.user_id]);
      await this.event(s.user_id, null, 'refresh_reuse_detected');
      this.bad();
    }
    if (new Date(s.expires_at) < new Date() || s.status !== 'active') this.bad();
    // Claim the token atomically: of two simultaneous requests with the same token only one wins, the other is treated as reuse.
    const claimed = await this.db.query('update sessions set revoked_at = now() where id = $1 and revoked_at is null returning id', [s.id]);
    if (!claimed.rowCount) {
      await this.db.query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [s.user_id]);
      await this.event(s.user_id, null, 'refresh_reuse_detected');
      this.bad();
    }
    return this.issue({ id: s.user_id, company_id: s.company_id }, ua, s.family_id);
  }

  /** Changes the caller's password after checking the current one, and ends every session so a stolen session cannot outlive the change. */
  async changePassword(userId: string, current: string, next: string, ip?: string) {
    const u = (await this.db.query('select id, email, password_hash, user_type from users where id=$1', [userId])).rows[0];
    if (!u || !(await verifyPassword(current, u.password_hash))) { await this.event(userId, u?.email ?? null, 'password_change_failed', ip); throw new UnauthorizedException({ code: 'invalid_credentials' }); }
    if (next.length < (u.user_type === 'customer' ? 8 : 12)) throw new BadRequestException({ code: u.user_type === 'customer' ? 'weak_password_customer' : 'weak_password' });
    if (next === current) throw new BadRequestException({ code: 'password_unchanged' });
    await this.db.query('update users set password_hash=$2, failed_attempts=0, locked_until=null where id=$1', [userId, await hashPassword(next)]);
    await this.db.query('update sessions set revoked_at = now() where user_id=$1 and revoked_at is null', [userId]);
    await this.event(userId, u.email, 'password_changed', ip);
    return { ok: true };
  }

  async logout(refreshToken: string) {
    await this.db.query('update sessions set revoked_at = now() where refresh_hash = $1 and revoked_at is null', [sha256(refreshToken)]);
  }

  /** Verifies the access token and re-reads the user, so suspension takes effect immediately. */
  async authenticate(token: string): Promise<AuthUser> {
    let p: jwt.JwtPayload;
    try { p = jwt.verify(token, this.secret, { algorithms: ['HS256'] }) as jwt.JwtPayload; } catch { this.bad(); }
    if (p.purpose) this.bad(); // challenge tokens are never valid as access tokens
    // The sign-in must still be open: after logout, reuse detection or a password change the token stops working at once.
    if (typeof p.fam !== 'string' || !/^[0-9a-f-]{36}$/i.test(p.fam)) this.bad();
    const r = await this.db.query(
      `select id, company_id, preferred_language, status, user_type,
              exists(select 1 from sessions s where s.family_id = $2::uuid and s.user_id = users.id and s.revoked_at is null and s.expires_at > now()) as open
         from users where id = $1`, [p.sub, p.fam]);
    const u = r.rows[0];
    if (!u || u.status !== 'active' || !u.open) this.bad();
    return { id: u.id, companyId: u.company_id, language: u.preferred_language, type: u.user_type };
  }
}
