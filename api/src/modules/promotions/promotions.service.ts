import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Db, DB, Queryable } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { JournalService } from '../accounting/journal.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';

export const PROMOTION = 'promotion';
const norm = (c: string) => c.trim().toUpperCase();

/**
 * Coupons and loyalty vouchers.
 * - Every discount is paid by the company (platform-funded). Merchant-funded discounts are refused until someone decides how a merchant's payout should change.
 * - A coupon is usable only when it was approved by someone other than its creator AND the accountant has chosen the expense account that will carry it, so a discount can always be booked.
 * - Use is counted atomically, so a coupon with 100 uses is never used 101 times. Customers cannot guess whether a code exists or why it failed beyond a clear reason.
 * - Tax is not touched: it stays on the undiscounted subtotal as it already was.
 */
@Injectable()
export class PromotionsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService,
    private readonly journal: JournalService, private readonly settings: SettingsService) {}

  onModuleInit() {
    this.approvals.register(PROMOTION,
      async (q, req) => {
        const p = (await q.query(`select company_id from promotions where id=$1 and status='pending_approval' for update`, [(req.payload as any).promotionId])).rows[0];
        if (!p) throw new Error('promotion is no longer pending');
        await this.journal.mapped(q, p.company_id, 'promotion_expense'); // throws when the accountant has not chosen the account: nothing becomes active
        await q.query(`update promotions set status='active' where id=$1`, [(req.payload as any).promotionId]);
      },
      async (q, req) => { await q.query(`update promotions set status='rejected' where id=$1 and status='pending_approval'`, [(req.payload as any).promotionId]); },
      async (q, req, actorId) => {
        const p = (await q.query('select created_by from promotions where id=$1', [(req.payload as any).promotionId])).rows[0];
        if (p?.created_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
  }

  // ---- campaigns ----
  async create(u: AuthUser, d: { code: string; title: string; kind: 'percent' | 'fixed'; value: number; maxDiscount?: number; minSubtotal?: number; startsAt: string; endsAt: string; maxUses?: number; perCustomerLimit?: number; merchantId?: string }) {
    await this.authz.assert(u.id, 'promotions.manage');
    if (new Date(d.endsAt) <= new Date(d.startsAt)) throw new BadRequestException({ code: 'window_invalid' });
    if (d.kind === 'percent' && d.value > 100) throw new BadRequestException({ code: 'percent_over_100' });
    return this.db.tx(async q => {
      const code = norm(d.code);
      if ((await q.query('select 1 from promotions where company_id=$1 and code=$2', [u.companyId, code])).rowCount) throw new ConflictException({ code: 'coupon_code_exists' });
      if (d.merchantId && !(await q.query('select 1 from merchants where id=$1 and company_id=$2', [d.merchantId, u.companyId])).rowCount) throw new NotFoundException({ code: 'merchant_not_found' });
      const p = (await q.query(`insert into promotions(company_id,code,title,kind,value,max_discount,min_subtotal,starts_at,ends_at,max_uses,per_customer_limit,merchant_id,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
        [u.companyId, code, d.title, d.kind, d.value, d.maxDiscount ?? null, d.minSubtotal ?? 0, d.startsAt, d.endsAt, d.maxUses ?? null, d.perCustomerLimit ?? 1, d.merchantId ?? null, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'promotion.created', entityType: 'promotion', entityId: p.id, after: { code, kind: d.kind, value: d.value } });
      return { id: p.id, code, status: 'draft' };
    });
  }

  async submit(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'promotions.manage');
    return this.db.tx(async q => {
      const p = (await q.query('select * from promotions where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
      if (!p) throw new NotFoundException({ code: 'coupon_not_found' });
      if (p.status !== 'draft') throw new ConflictException({ code: 'coupon_not_draft' });
      await this.journal.mapped(q, u.companyId, 'promotion_expense'); // checked now so approval cannot fail later for a configuration reason
      const exposure = p.kind === 'fixed' && p.max_uses ? Number(p.value) * p.max_uses : undefined;
      const req = await this.approvals.request(q, u, PROMOTION, { promotionId: id }, { amount: exposure, reason: `${p.code}: ${p.title}`.slice(0, 300) });
      await q.query(`update promotions set status='pending_approval', approval_id=$2 where id=$1`, [id, req.id]);
      return { id, status: 'pending_approval', approvalId: req.id };
    });
  }

  async setPaused(u: AuthUser, id: string, paused: boolean) {
    await this.authz.assert(u.id, 'promotions.manage');
    return this.db.tx(async q => {
      const p = (await q.query('select status from promotions where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
      if (!p) throw new NotFoundException({ code: 'coupon_not_found' });
      if (paused ? p.status !== 'active' : p.status !== 'paused') throw new ConflictException({ code: 'coupon_status_invalid', status: p.status });
      await q.query('update promotions set status=$2 where id=$1', [id, paused ? 'paused' : 'active']);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: paused ? 'promotion.paused' : 'promotion.resumed', entityType: 'promotion', entityId: id });
      return { id, status: paused ? 'paused' : 'active' };
    });
  }

  async list(u: AuthUser) {
    await this.authz.assertAny(u.id, 'promotions.read');
    return (await this.db.query(`select id, code, title, kind, value::text, max_discount::text, min_subtotal::text, starts_at, ends_at, max_uses, used_count, per_customer_limit, merchant_id, origin, status,
      case when status='active' and ends_at < now() then 'expired' when status='active' and starts_at > now() then 'scheduled' else status end as effective_status
      from promotions where company_id=$1 and origin='campaign' order by created_at desc ${pageSql(300)}`, [u.companyId])).rows;
  }
  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'promotions.read');
    const p = (await this.db.query('select * from promotions where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!p) throw new NotFoundException({ code: 'coupon_not_found' });
    p.redemptions = (await this.db.query(`select r.order_id, o.order_no, r.customer_id, r.discount::text, r.created_at, exists (select 1 from promotion_redemption_releases x where x.redemption_id=r.id) as released from promotion_redemptions r join orders o on o.id=r.order_id where r.promotion_id=$1 order by r.created_at desc limit 200`, [id])).rows;
    p.total_discount = (await this.db.query('select coalesce(sum(discount),0)::text as t from promotion_redemptions r where r.promotion_id=$1 and not exists (select 1 from promotion_redemption_releases x where x.redemption_id=r.id)', [id])).rows[0].t;
    return p;
  }

  // ---- using a coupon ----
  /** Validates a code against an order's subtotal and returns the discount. Does NOT use it up; checkout calls recordRedemption in the same transaction. */
  async redeemCheck(q: Queryable, u: AuthUser, rawCode: string, subtotalCents: number, merchantId: string) {
    const p = (await q.query('select * from promotions where company_id=$1 and code=$2', [u.companyId, norm(rawCode)])).rows[0];
    if (!p || p.status !== 'active') throw new BadRequestException({ code: 'coupon_invalid' });
    const now = Date.now();
    if (now < +new Date(p.starts_at)) throw new BadRequestException({ code: 'coupon_not_started' });
    if (now > +new Date(p.ends_at)) throw new BadRequestException({ code: 'coupon_expired' });
    if (p.merchant_id && p.merchant_id !== merchantId) throw new BadRequestException({ code: 'coupon_wrong_merchant' });
    if (p.customer_id && p.customer_id !== u.id) throw new BadRequestException({ code: 'coupon_invalid' }); // someone else's voucher looks like any unknown code
    if (subtotalCents < toCents(p.min_subtotal)) throw new BadRequestException({ code: 'coupon_below_minimum', minimum: String(p.min_subtotal) });
    if (p.max_uses !== null && p.used_count >= p.max_uses) throw new BadRequestException({ code: 'coupon_exhausted' });
    const mine = (await q.query('select count(*)::int as n from promotion_redemptions r where r.promotion_id=$1 and r.customer_id=$2 and not exists (select 1 from promotion_redemption_releases x where x.redemption_id=r.id)', [p.id, u.id])).rows[0].n;
    if (mine >= p.per_customer_limit) throw new BadRequestException({ code: 'coupon_already_used' });
    await this.journal.mapped(q, u.companyId, 'promotion_expense').catch(() => { throw new BadRequestException({ code: 'coupon_unavailable' }); }); // never promise a discount that cannot be booked
    let off = p.kind === 'percent' ? Math.round((subtotalCents * Number(p.value)) / 100) : toCents(p.value);
    if (p.max_discount !== null) off = Math.min(off, toCents(p.max_discount));
    off = Math.min(off, subtotalCents);
    if (off <= 0) throw new BadRequestException({ code: 'coupon_no_discount' });
    return { id: p.id as string, discountCents: off };
  }

  /** Counts the use atomically and keeps the proof. Fails if the last use was just taken by someone else. */
  async recordRedemption(q: Queryable, promotionId: string, orderId: string, customerId: string, discountCents: number) {
    const r = await q.query('update promotions set used_count = used_count + 1 where id=$1 and (max_uses is null or used_count < max_uses)', [promotionId]);
    if (!r.rowCount) throw new BadRequestException({ code: 'coupon_exhausted' });
    await q.query('insert into promotion_redemptions(promotion_id,order_id,customer_id,discount) values ($1,$2,$3,$4)', [promotionId, orderId, customerId, fromCents(discountCents)]);
  }

  /** What the customer's current cart would cost with a code. */
  async quote(u: AuthUser, code: string) {
    return this.db.tx(async q => {
      const cart = (await q.query('select id, merchant_id from carts where user_id=$1', [u.id])).rows[0];
      const lines = cart ? (await q.query(`select ci.qty, coalesce(v.price, p.base_price) as price from cart_items ci join products p on p.id=ci.product_id left join product_variants v on v.id=ci.variant_id where ci.cart_id=$1`, [cart.id])).rows : [];
      if (!lines.length) throw new BadRequestException({ code: 'cart_empty' });
      const subtotal = lines.reduce((s: number, l: any) => s + toCents(l.price) * l.qty, 0);
      const r = await this.redeemCheck(q, u, code, subtotal, cart.merchant_id);
      return { subtotal: fromCents(subtotal), discount: fromCents(r.discountCents), subtotalAfterDiscount: fromCents(subtotal - r.discountCents) };
    });
  }

  // ---- loyalty ----
  async balance(q: Queryable, customerId: string) { return Number((await q.query('select coalesce(sum(points),0)::int as b from loyalty_ledger where customer_id=$1', [customerId])).rows[0].b); }

  async myLoyalty(u: AuthUser) {
    const rate = await this.settings.getValue<number>(this.db, u.companyId, 'loyalty.points_per_100_dzd');
    return { enabled: rate > 0, balance: await this.balance(this.db, u.id),
      history: (await this.db.query('select kind, points, order_id, note, created_at from loyalty_ledger where customer_id=$1 order by id desc limit 100', [u.id])).rows };
  }

  /** Turns points into a single-use voucher worth points x the value per point management set. Unspent vouchers that expire do not give points back. */
  async redeem(u: AuthUser, points: number) {
    return this.db.tx(async q => {
      const per = await this.settings.getValue<number>(q, u.companyId, 'loyalty.voucher_dzd_per_point');
      if (!(per > 0)) throw new ConflictException({ code: 'loyalty_off' });
      await this.journal.mapped(q, u.companyId, 'promotion_expense').catch(() => { throw new ConflictException({ code: 'coupon_unavailable' }); });
      await q.query('select id from users where id=$1 for update', [u.id]); // one redemption at a time per customer
      if (points > (await this.balance(q, u.id))) throw new ConflictException({ code: 'not_enough_points' });
      const days = await this.settings.getValue<number>(q, u.companyId, 'loyalty.voucher_valid_days');
      const code = `LV-${randomBytes(5).toString('hex').toUpperCase()}`, value = Math.round(points * per * 100) / 100;
      const p = (await q.query(`insert into promotions(company_id,code,title,kind,value,starts_at,ends_at,max_uses,per_customer_limit,customer_id,origin,status) values ($1,$2,$3,'fixed',$4,now(),now() + ($5 * interval '1 day'),1,1,$6,'loyalty_voucher','active') returning id, ends_at`,
        [u.companyId, code, `Loyalty voucher, ${points} points`, value, days, u.id])).rows[0];
      await q.query(`insert into loyalty_ledger(company_id,customer_id,kind,points,promotion_id,note) values ($1,$2,'redeem',$3,$4,$5)`, [u.companyId, u.id, -points, p.id, `Voucher ${code}`]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'loyalty.redeemed', entityType: 'promotion', entityId: p.id, after: { points, value, code } });
      return { code, value: value.toFixed(2), expiresAt: p.ends_at, pointsLeft: await this.balance(q, u.id) };
    });
  }

  async adjust(u: AuthUser, customerId: string, points: number, note: string) {
    await this.authz.assert(u.id, 'promotions.manage');
    if (!points) throw new BadRequestException({ code: 'invalid_quantity' });
    return this.db.tx(async q => {
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and user_type='customer' for update`, [customerId, u.companyId])).rowCount) throw new NotFoundException({ code: 'customer_not_found' });
      if ((await this.balance(q, customerId)) + points < 0) throw new ConflictException({ code: 'not_enough_points' });
      await q.query(`insert into loyalty_ledger(company_id,customer_id,kind,points,note,created_by) values ($1,$2,'adjust',$3,$4,$5)`, [u.companyId, customerId, points, note, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'loyalty.adjusted', entityType: 'user', entityId: customerId, after: { points }, reason: note });
      return { customerId, balance: await this.balance(q, customerId) };
    });
  }

  /** Scheduler job: gives points for completed orders from the last 60 days that have none yet. With the rate at 0 (default) it does nothing. */
  async awardFor(companyId: string) {
    const rate = await this.settings.getValue<number>(this.db, companyId, 'loyalty.points_per_100_dzd');
    if (!(rate > 0)) return { awarded: 0, disabled: true };
    return this.db.tx(async q => {
      const rows = (await q.query(`select o.id, o.customer_id, o.subtotal, o.discount_total from orders o where o.company_id=$1 and o.status='completed' and o.created_at > now() - interval '60 days'
        and not exists (select 1 from loyalty_ledger l where l.order_id=o.id) order by o.created_at limit 500`, [companyId])).rows;
      let awarded = 0;
      for (const o of rows) {
        const pts = Math.floor(((toCents(o.subtotal) - toCents(o.discount_total)) * rate) / 10000); // points on what the customer actually paid for goods
        if (pts <= 0) continue;
        const r = await q.query(`insert into loyalty_ledger(company_id,customer_id,kind,points,order_id) values ($1,$2,'earn',$3,$4) on conflict (order_id) do nothing`, [companyId, o.customer_id, pts, o.id]);
        if (r.rowCount) awarded++;
      }
      return { awarded, disabled: false };
    });
  }
}
