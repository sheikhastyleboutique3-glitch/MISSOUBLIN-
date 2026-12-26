import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { Db, DB } from '../../db/db';
import { hashPassword, sha256 } from '../../common/password';
import { normalizePhone } from '../../common/phone';
import { SMS, SmsPort } from '../messaging/sms.port';
import { AuthUser } from '../identity/auth.service';

const OTP_TTL_MIN = 10, OTP_MAX_ATTEMPTS = 5, OTP_RESEND_SECONDS = 60;

@Injectable()
export class CustomersService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(SMS) private readonly sms: SmsPort) {}

  private async companyId(): Promise<string> {
    const r = (await this.db.query('select id from companies order by created_at limit 1')).rows[0];
    if (!r) throw new BadRequestException({ code: 'not_configured' });
    return r.id;
  }

  async register(d: { phone: string; fullName: string; password: string; language?: string }) {
    const phone = normalizePhone(d.phone);
    if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    if (d.password.length < 8) throw new BadRequestException({ code: 'weak_password_customer' });
    const cid = await this.companyId(); const hash = await hashPassword(d.password);
    let id: string;
    // An unverified account is only a claim on the number. A new registration replaces it, so nobody can squat on someone else's phone.
    const stale = (await this.db.query(`select id from users where phone=$1 and user_type='customer' and phone_verified_at is null`, [phone])).rows[0];
    if (stale) {
      await this.db.query('update users set full_name=$2, password_hash=$3, preferred_language=$4 where id=$1', [stale.id, d.fullName, hash, d.language ?? 'dz']);
      await this.db.query('update sessions set revoked_at = now() where user_id=$1 and revoked_at is null', [stale.id]);
      await this.db.query(`update phone_otps set consumed_at = now() where phone=$1 and purpose='verify' and consumed_at is null`, [phone]);
      let sent = true; try { await this.sendOtp(phone); } catch { sent = false; }
      return { id: stale.id as string, phone, otpSent: sent };
    }
    try {
      id = (await this.db.query(
        `insert into users(company_id, phone, full_name, password_hash, preferred_language, user_type) values ($1,$2,$3,$4,$5,'customer') returning id`,
        [cid, phone, d.fullName, hash, d.language ?? 'dz'])).rows[0].id;
    } catch (e: any) {
      if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'phone_taken' });
      throw e;
    }
    // The account exists even if the SMS fails; the customer can ask for a new code.
    let otpSent = true;
    try { await this.sendOtp(phone); } catch { otpSent = false; }
    return { id, phone, otpSent };
  }

  async sendOtp(phone: string) {
    const last = (await this.db.query(`select created_at from phone_otps where phone=$1 and purpose='verify' order by created_at desc limit 1`, [phone])).rows[0];
    if (last && Date.now() - new Date(last.created_at).getTime() < OTP_RESEND_SECONDS * 1000) throw new BadRequestException({ code: 'otp_too_soon' });
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.db.query(`insert into phone_otps(phone, code_hash, expires_at) values ($1,$2, now() + ($3 || ' minutes')::interval)`, [phone, sha256(`${phone}:${code}`), String(OTP_TTL_MIN)]);
    await this.sms.send(phone, `MISSOUBLIN: ${code}`);
  }

  async resendOtp(rawPhone: string) {
    const phone = normalizePhone(rawPhone);
    if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    const u = (await this.db.query(`select id from users where phone=$1 and phone_verified_at is null and user_type='customer'`, [phone])).rows[0];
    if (u) await this.sendOtp(phone); // same answer whether or not the number exists
    return { ok: true };
  }

  async verifyPhone(rawPhone: string, code: string) {
    const phone = normalizePhone(rawPhone);
    if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    return this.db.tx(async q => {
      const o = (await q.query(`select * from phone_otps where phone=$1 and purpose='verify' and consumed_at is null order by created_at desc limit 1 for update`, [phone])).rows[0];
      if (!o || new Date(o.expires_at) < new Date() || o.attempts >= OTP_MAX_ATTEMPTS) throw new UnauthorizedException({ code: 'invalid_otp' });
      if (o.code_hash !== sha256(`${phone}:${code}`)) {
        await q.query('update phone_otps set attempts = attempts + 1 where id=$1', [o.id]);
        return { verified: false as const };
      }
      await q.query('update phone_otps set consumed_at = now() where id=$1', [o.id]);
      await q.query('update users set phone_verified_at = now() where phone=$1', [phone]);
      return { verified: true as const };
    }).then(r => { if (!r.verified) throw new UnauthorizedException({ code: 'invalid_otp' }); return r; });
  }

  // ---- addresses (always scoped to the signed-in customer) ----
  async addAddress(u: AuthUser, d: { label: string; wilaya: string; commune: string; street: string; details?: string; lat?: number; lng?: number; isDefault?: boolean }) {
    return this.db.tx(async q => {
      if (d.isDefault) await q.query('update customer_addresses set is_default=false where user_id=$1', [u.id]);
      const first = !(await q.query('select 1 from customer_addresses where user_id=$1 and deleted_at is null', [u.id])).rowCount;
      return (await q.query(
        `insert into customer_addresses(user_id,label,wilaya,commune,street,details,lat,lng,is_default) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
        [u.id, d.label, d.wilaya, d.commune, d.street, d.details ?? null, d.lat ?? null, d.lng ?? null, d.isDefault || first])).rows[0];
    });
  }
  async listAddresses(u: AuthUser) {
    return (await this.db.query('select * from customer_addresses where user_id=$1 and deleted_at is null order by is_default desc, created_at', [u.id])).rows;
  }
  async deleteAddress(u: AuthUser, id: string) {
    // Soft delete: past orders keep their own address snapshot.
    const r = await this.db.query('update customer_addresses set deleted_at=now(), is_default=false where id=$1 and user_id=$2 and deleted_at is null', [id, u.id]);
    if (!r.rowCount) throw new NotFoundException({ code: 'address_not_found' });
  }
  async profile(u: AuthUser) {
    return (await this.db.query('select u.id, u.phone, u.full_name, u.preferred_language, u.phone_verified_at is not null as phone_verified, coalesce(cp.marketing_consent, false) as marketing_consent from users u left join customer_profiles cp on cp.user_id=u.id where u.id=$1', [u.id])).rows[0];
  }
}
