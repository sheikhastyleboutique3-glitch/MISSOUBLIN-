import { BadRequestException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Db, DB } from '../../db/db';
import { Cipher } from '../../common/crypto';
import { sha256, verifyPassword } from '../../common/password';
import { newTotpSecret, otpauthUrl, verifyTotp } from '../../common/totp';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from './authz.service';
import { AuthUser } from './auth.service';

const RECOVERY_CODES = 8;
const bad = (code: string) => new UnauthorizedException({ code });

@Injectable()
export class MfaService {
  constructor(@Inject(DB) private readonly db: Db, @Inject('CIPHER') private readonly cipher: Cipher,
    private readonly audit: AuditService, private readonly authz: AuthzService) {}

  async isEnabled(userId: string) {
    return ((await this.db.query('select 1 from mfa_factors where user_id=$1 and enabled', [userId])).rowCount ?? 0) > 0;
  }

  /** Starts enrollment. The factor stays inactive until a valid code proves the authenticator works. */
  async setup(actor: AuthUser) {
    if (await this.isEnabled(actor.id)) throw new BadRequestException({ code: 'mfa_already_enabled' });
    const secret = newTotpSecret();
    await this.db.query(
      `insert into mfa_factors(user_id, secret_enc, enabled) values ($1,$2,false)
       on conflict (user_id) do update set secret_enc = excluded.secret_enc, enabled = false, last_step = 0`,
      [actor.id, this.cipher.encrypt(secret)]);
    const email = (await this.db.query('select email from users where id=$1', [actor.id])).rows[0].email;
    return { secret, otpauthUrl: otpauthUrl(secret, email) };
  }

  async enable(actor: AuthUser, code: string) {
    const f = (await this.db.query('select * from mfa_factors where user_id=$1', [actor.id])).rows[0];
    if (!f) throw new NotFoundException({ code: 'mfa_not_started' });
    if (f.enabled) throw new BadRequestException({ code: 'mfa_already_enabled' });
    const step = verifyTotp(this.cipher.decrypt(f.secret_enc), code);
    if (step === null) throw bad('invalid_mfa_code');
    const plain = Array.from({ length: RECOVERY_CODES }, () => randomBytes(5).toString('hex'));
    await this.db.tx(async q => {
      await q.query('update mfa_factors set enabled=true, enabled_at=now(), last_step=$2 where user_id=$1', [actor.id, step]);
      await q.query('delete from mfa_recovery_codes where user_id=$1', [actor.id]);
      for (const c of plain) await q.query('insert into mfa_recovery_codes(user_id, code_hash) values ($1,$2)', [actor.id, sha256(c)]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'mfa.enabled', entityType: 'user', entityId: actor.id });
    });
    return { recoveryCodes: plain }; // shown once; only hashes are stored
  }

  async disable(actor: AuthUser, password: string, code: string) {
    const u = (await this.db.query('select password_hash from users where id=$1', [actor.id])).rows[0];
    if (!(await verifyPassword(password, u.password_hash))) throw bad('invalid_credentials');
    if (!(await this.verifySecondFactor(actor.id, code))) throw bad('invalid_mfa_code');
    await this.db.tx(async q => {
      await q.query('delete from mfa_recovery_codes where user_id=$1', [actor.id]);
      await q.query('delete from mfa_factors where user_id=$1', [actor.id]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'mfa.disabled', entityType: 'user', entityId: actor.id });
    });
  }

  /** Account recovery for a user who lost their device. Audited with a reason; all sessions are revoked. */
  async adminReset(actor: AuthUser, userId: string, reason: string) {
    await this.authz.assert(actor.id, 'identity.mfa.reset');
    if (userId === actor.id) throw new BadRequestException({ code: 'cannot_change_own_status' });
    await this.db.tx(async q => {
      const u = (await q.query('select id from users where id=$1 and company_id=$2', [userId, actor.companyId])).rows[0];
      if (!u) throw new NotFoundException({ code: 'user_not_found' });
      await q.query('delete from mfa_recovery_codes where user_id=$1', [userId]);
      await q.query('delete from mfa_factors where user_id=$1', [userId]);
      await q.query('update sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [userId]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'mfa.reset', entityType: 'user', entityId: userId, reason });
    });
  }

  /** Accepts a current TOTP code (each time step usable once) or a single-use recovery code. */
  async verifySecondFactor(userId: string, code: string): Promise<boolean> {
    const f = (await this.db.query('select * from mfa_factors where user_id=$1 and enabled', [userId])).rows[0];
    if (!f) return false;
    const step = verifyTotp(this.cipher.decrypt(f.secret_enc), code);
    if (step !== null) {
      // Atomic: the update only succeeds if this step is newer than the last one used (blocks replay).
      const r = await this.db.query('update mfa_factors set last_step=$2 where user_id=$1 and last_step < $2', [userId, step]);
      return r.rowCount > 0;
    }
    const r = await this.db.query('update mfa_recovery_codes set used_at=now() where user_id=$1 and code_hash=$2 and used_at is null', [userId, sha256(code.trim().toLowerCase())]);
    return r.rowCount > 0;
  }
}
