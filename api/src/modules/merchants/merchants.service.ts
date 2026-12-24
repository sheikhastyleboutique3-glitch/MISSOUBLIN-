import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { hashPassword } from '../../common/password';
import { normalizePhone } from '../../common/phone';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

export type MerchantCtx = { merchantId: string; role: 'owner' | 'manager' | 'staff'; status: string };

@Injectable()
export class MerchantsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  /** Public self-registration. The merchant stays pending (and unable to sell) until staff approve it. */
  async register(d: { businessName: string; ownerName: string; email: string; phone: string; password: string; categoryCode?: string; registrationNo?: string }) {
    const phone = normalizePhone(d.phone);
    if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    if (d.password.length < 12) throw new BadRequestException({ code: 'weak_password' });
    const company = (await this.db.query('select id from companies order by created_at limit 1')).rows[0];
    if (!company) throw new BadRequestException({ code: 'not_configured' });
    const hash = await hashPassword(d.password);
    return this.db.tx(async q => {
      let cat: string | null = null;
      if (d.categoryCode) {
        cat = (await q.query('select id from categories where company_id=$1 and code=$2 and active', [company.id, d.categoryCode])).rows[0]?.id;
        if (!cat) throw new BadRequestException({ code: 'unknown_category' });
      }
      let uid: string;
      try {
        uid = (await q.query(
          `insert into users(company_id,email,phone,full_name,password_hash,user_type) values ($1,$2,$3,$4,$5,'merchant') returning id`,
          [company.id, d.email.trim().toLowerCase(), phone, d.ownerName, hash])).rows[0].id;
      } catch (e: any) {
        if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'account_exists' });
        throw e;
      }
      const m = (await q.query(`insert into merchants(company_id,name,category_id,phone,registration_no) values ($1,$2,$3,$4,$5) returning id,name,status`,
        [company.id, d.businessName, cat, phone, d.registrationNo ?? null])).rows[0];
      await q.query(`insert into merchant_users(merchant_id,user_id,role) values ($1,$2,'owner')`, [m.id, uid]);
      await this.audit.log(q, { companyId: company.id, actorId: uid, action: 'merchant.registered', entityType: 'merchant', entityId: m.id, after: m });
      return m;
    });
  }

  /** The merchant the signed-in user works for. `write` limits to owner/manager; `approved` requires an approved merchant. */
  async context(u: AuthUser, opts: { write?: boolean; approved?: boolean } = {}, q: Queryable = this.db): Promise<MerchantCtx> {
    if (u.type !== 'merchant') throw new ForbiddenException({ code: 'wrong_account_type' });
    const r = (await q.query(
      `select mu.merchant_id, mu.role, m.status from merchant_users mu join merchants m on m.id = mu.merchant_id where mu.user_id=$1 limit 1`, [u.id])).rows[0];
    if (!r) throw new ForbiddenException({ code: 'no_merchant' });
    if (opts.write && r.role === 'staff') throw new ForbiddenException({ code: 'merchant_role_insufficient' });
    if (opts.approved !== false && r.status !== 'approved') throw new ForbiddenException({ code: 'merchant_not_approved' });
    return { merchantId: r.merchant_id, role: r.role, status: r.status };
  }

  async mine(u: AuthUser) {
    const c = await this.context(u, { approved: false });
    return (await this.db.query('select id,name,status,status_reason from merchants where id=$1', [c.merchantId])).rows[0];
  }

  // ---- staff side ----
  async listForStaff(actor: AuthUser, status?: string) {
    await this.authz.assert(actor.id, 'merchants.read');
    return (await this.db.query(
      `select id,name,status,status_reason,phone,registration_no,commission_rate,created_at from merchants where company_id=$1 and ($2::text is null or status=$2) order by created_at desc`,
      [actor.companyId, status ?? null])).rows;
  }

  async decide(actor: AuthUser, merchantId: string, status: 'approved' | 'rejected' | 'suspended', reason: string, commissionRate?: number) {
    await this.authz.assert(actor.id, 'merchants.decide');
    return this.db.tx(async q => {
      const before = (await q.query('select * from merchants where id=$1 and company_id=$2 for update', [merchantId, actor.companyId])).rows[0];
      if (!before) throw new NotFoundException({ code: 'merchant_not_found' });
      const ok: Record<string, string[]> = { pending: ['approved', 'rejected'], approved: ['suspended'], suspended: ['approved'], rejected: [] };
      if (!ok[before.status].includes(status)) throw new BadRequestException({ code: 'invalid_merchant_transition' });
      const after = (await q.query(
        `update merchants set status=$2, status_reason=$3, decided_by=$4, decided_at=now(), commission_rate=coalesce($5, commission_rate) where id=$1 returning *`,
        [merchantId, status, reason, actor.id, commissionRate ?? null])).rows[0];
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: `merchant.${status}`, entityType: 'merchant', entityId: merchantId, before, after, reason });
      return after;
    });
  }

  /** The commission is a commercial term set per merchant. It is never guessed: settlements and accounting wait until it is set. */
  async setCommission(actor: AuthUser, merchantId: string, rate: number, reason: string) {
    await this.authz.assert(actor.id, 'merchants.decide');
    return this.db.tx(async q => {
      const before = (await q.query('select id, commission_rate from merchants where id=$1 and company_id=$2 for update', [merchantId, actor.companyId])).rows[0];
      if (!before) throw new NotFoundException({ code: 'merchant_not_found' });
      await q.query('update merchants set commission_rate=$2 where id=$1', [merchantId, rate]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'merchant.commission_set', entityType: 'merchant', entityId: merchantId, before: { rate: before.commission_rate }, after: { rate }, reason });
      return { id: merchantId, commissionRate: rate };
    });
  }

  // ---- branches (merchant owners/managers) ----
  async addBranch(u: AuthUser, d: { name: string; wilaya: string; commune: string; street: string; lat?: number; lng?: number }) {
    const c = await this.context(u, { write: true });
    return (await this.db.query(
      `insert into merchant_branches(merchant_id,name,wilaya,commune,street,lat,lng) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [c.merchantId, d.name, d.wilaya, d.commune, d.street, d.lat ?? null, d.lng ?? null])).rows[0];
  }
  async listBranches(u: AuthUser) {
    const c = await this.context(u);
    return (await this.db.query('select * from merchant_branches where merchant_id=$1 and active order by created_at', [c.merchantId])).rows;
  }
  async setAccepting(u: AuthUser, branchId: string, accepting: boolean) {
    const c = await this.context(u); // staff-level merchant users may open/close the counter
    const r = await this.db.query('update merchant_branches set accepting_orders=$3 where id=$1 and merchant_id=$2 returning *', [branchId, c.merchantId, accepting]);
    if (!r.rowCount) throw new NotFoundException({ code: 'branch_not_found' });
    return r.rows[0];
  }
}
