import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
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

  private sign(u: { id: string; company_id: string }) {
    return jwt.sign({ sub: u.id, cid: u.company_id }, this.secret, { algorithm: 'HS256', expiresIn: ACCESS_TTL_S });
  }

  private async issue(u: { id: string; company_id: string }, ua?: string): Promise<Tokens> {
    const refresh = newToken();
    await this.db.query(
      `insert into sessions(user_id, refresh_hash, user_agent, expires_at) values ($1,$2,$3, now() + ($4 || ' days')::interval)`,
      [u.id, sha256(refresh), ua ?? null, String(REFRESH_TTL_DAYS)],
    );
    return { accessToken: this.sign(u), refreshToken: refresh, expiresIn: ACCESS_TTL_S };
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
    const n = u.failed_attempts + 1;
    const lock = n >= MAX_FAILED_ATTEMPTS;
    await this.db.query(
      `update users set failed_attempts = $2, locked_until = case when $3 then now() + ($4 || ' minutes')::interval else locked_until end where id = $1`,
      [u.id, lock ? 0 : n, lock, String(LOCK_MINUTES)]);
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
      `select s.id, s.user_id, s.revoked_at, s.expires_at, u.company_id, u.status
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
    await this.db.query('update sessions set revoked_at = now() where id = $1', [s.id]);
    return this.issue({ id: s.user_id, company_id: s.company_id }, ua);
  }

  async logout(refreshToken: string) {
    await this.db.query('update sessions set revoked_at = now() where refresh_hash = $1 and revoked_at is null', [sha256(refreshToken)]);
  }

  /** Verifies the access token and re-reads the user, so suspension takes effect immediately. */
  async authenticate(token: string): Promise<AuthUser> {
    let p: jwt.JwtPayload;
    try { p = jwt.verify(token, this.secret, { algorithms: ['HS256'] }) as jwt.JwtPayload; } catch { this.bad(); }
    if (p.purpose) this.bad(); // challenge tokens are never valid as access tokens
    const r = await this.db.query('select id, company_id, preferred_language, status, user_type from users where id = $1', [p.sub]);
    const u = r.rows[0];
    if (!u || u.status !== 'active') this.bad();
    return { id: u.id, companyId: u.company_id, language: u.preferred_language, type: u.user_type };
  }
}
