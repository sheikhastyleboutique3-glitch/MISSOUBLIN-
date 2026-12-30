import { NotificationsService } from '../notifications/notifications.service';
import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { PermissionDenied } from '../../common/errors';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { MerchantsService } from '../merchants/merchants.service';
import { PromotionsService } from '../promotions/promotions.service';
import { OrderStatusService } from './order-status.service';
import { randomInt } from 'crypto';
import { SettingsService } from '../settings/settings.service';

const FOOD_CATEGORIES = new Set(['restaurants', 'fast_food', 'cafes', 'bakeries']);
const MIN_SCHEDULE_LEAD_MS = 15 * 60_000;

/** Default order status graph, seeded per company and editable as data. */
export const DEFAULT_TRANSITIONS: [string, string, string, boolean][] = [
  ['pending', 'accepted', 'merchant', false], ['pending', 'rejected', 'merchant', true],
  ['pending', 'cancelled', 'customer', false], ['pending', 'cancelled', 'staff', true],
  ['accepted', 'preparing', 'merchant', false], ['accepted', 'cancelled', 'staff', true],
  ['preparing', 'ready', 'merchant', false], ['preparing', 'cancelled', 'staff', true],
  ['ready', 'out_for_delivery', 'driver', false], ['ready', 'cancelled', 'staff', true],
  ['out_for_delivery', 'delivered', 'driver', false], ['out_for_delivery', 'delivery_failed', 'driver', true],
  ['delivered', 'completed', 'system', false],
  ['delivery_failed', 'ready', 'staff', true], ['delivery_failed', 'cancelled', 'staff', true],
];
export async function seedOrderTransitions(q: Queryable, companyId: string) {
  for (const [f, t, k, r] of DEFAULT_TRANSITIONS)
    await q.query('insert into order_transitions(company_id,from_status,to_status,actor_kind,requires_reason) values ($1,$2,$3,$4,$5) on conflict do nothing', [companyId, f, t, k, r]);
}

@Injectable()
export class OrdersService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly merchants: MerchantsService, private readonly settings: SettingsService, private readonly status: OrderStatusService, private readonly promotions: PromotionsService, private readonly notifications: NotificationsService) {}

  // ================= checkout =================
  async checkout(u: AuthUser, idempotencyKey: string, d: { addressId: string; branchId?: string; scheduledFor?: string; notes?: string; paymentMethod: 'cod'; couponCode?: string }) {
    if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 100) throw new BadRequestException({ code: 'idempotency_key_required' });
    if (u.type !== 'customer') throw new ForbiddenException({ code: 'wrong_account_type' });
    try {
      return await this.db.tx(q => this.checkoutTx(q, u, idempotencyKey, d));
    } catch (e: any) {
      // Two simultaneous submissions with the same key: the loser returns the winner's order.
      if ((e.code === '23505' || String(e.message).includes('unique')) && String(e.message).includes('idempotency')) {
        const o = (await this.db.query('select id from orders where customer_id=$1 and idempotency_key=$2', [u.id, idempotencyKey])).rows[0];
        if (o) return { ...(await this.getForCustomer(u, o.id)), replayed: true };
      }
      throw e;
    }
  }

  private async checkoutTx(q: Queryable, u: AuthUser, key: string, d: { addressId: string; branchId?: string; scheduledFor?: string; notes?: string; paymentMethod: 'cod'; couponCode?: string }) {
    const existing = (await q.query('select id from orders where customer_id=$1 and idempotency_key=$2', [u.id, key])).rows[0];
    if (existing) return { id: existing.id, replayed: true };

    const me = (await q.query('select phone_verified_at from users where id=$1', [u.id])).rows[0];
    if (!me.phone_verified_at) throw new ForbiddenException({ code: 'phone_not_verified' });

    const cart = (await q.query('select * from carts where user_id=$1 for update', [u.id])).rows[0];
    const lines = cart ? (await q.query(
      `select ci.qty, p.id as product_id, p.name as pname, p.active as p_active, p.merchant_id, p.base_price, p.track_stock,
              v.id as variant_id, v.name as vname, v.price as vprice, v.active as v_active, v.stock_qty as v_stock
         from cart_items ci join products p on p.id=ci.product_id left join product_variants v on v.id=ci.variant_id
        where ci.cart_id=$1 order by ci.id`, [cart.id])).rows : [];
    if (!lines.length) throw new BadRequestException({ code: 'cart_empty' });
    const merchantId: string = cart.merchant_id;
    if (lines.some((l: any) => l.merchant_id !== merchantId)) throw new BadRequestException({ code: 'cart_other_merchant' });

    const m = (await q.query(`select m.status, c.code as category from merchants m left join categories c on c.id=m.category_id where m.id=$1 and m.company_id=$2`, [merchantId, u.companyId])).rows[0];
    if (!m || m.status !== 'approved') throw new BadRequestException({ code: 'merchant_unavailable' });

    const addr = (await q.query('select * from customer_addresses where id=$1 and user_id=$2 and deleted_at is null', [d.addressId, u.id])).rows[0];
    if (!addr) throw new BadRequestException({ code: 'address_not_found' });

    const branch = d.branchId
      ? (await q.query('select * from merchant_branches where id=$1 and merchant_id=$2 and active', [d.branchId, merchantId])).rows[0]
      : (await q.query('select * from merchant_branches where merchant_id=$1 and active and accepting_orders order by created_at limit 1', [merchantId])).rows[0];
    if (!branch || !branch.accepting_orders) throw new BadRequestException({ code: 'merchant_closed' });

    let scheduledFor: Date | null = null;
    if (d.scheduledFor) {
      scheduledFor = new Date(d.scheduledFor);
      if (isNaN(+scheduledFor) || +scheduledFor < Date.now() + MIN_SCHEDULE_LEAD_MS) throw new BadRequestException({ code: 'invalid_schedule_time' });
    }

    // Prices come from the database, never from the client.
    let subtotal = 0;
    const priced = lines.map((l: any) => {
      if (!l.p_active || (l.variant_id && !l.v_active)) throw new BadRequestException({ code: 'product_unavailable', product: l.pname });
      const unit = toCents(l.variant_id ? l.vprice : l.base_price);
      subtotal += unit * l.qty;
      return { ...l, unit };
    });

    const minOrder = toCents(await this.settings.getValue<number>(q, u.companyId, 'orders.min_order_dzd'));
    if (subtotal < minOrder) throw new BadRequestException({ code: 'below_minimum_order', minimum: fromCents(minOrder) });
    const delivery = toCents(await this.settings.getValue<number>(q, u.companyId, 'orders.delivery_fee_dzd'));
    const taxRate = await this.settings.getValue<number>(q, u.companyId, 'orders.tax_rate_percent');
    const tax = Math.round(subtotal * taxRate / 100);
    // A coupon lowers what the customer pays. Tax stays on the undiscounted subtotal (existing rule, unchanged); the discount can never exceed the subtotal.
    const promo = d.couponCode ? await this.promotions.redeemCheck(q, u, d.couponCode, subtotal, merchantId) : null;
    const discount = promo?.discountCents ?? 0;
    const total = subtotal - discount + delivery + tax;

    const no = (await q.query(`select nextval('order_no_seq') as n`)).rows[0].n;
    const type = scheduledFor ? 'scheduled' : FOOD_CATEGORIES.has(m.category) ? 'food' : 'retail';
    const snapshot = { label: addr.label, wilaya: addr.wilaya, commune: addr.commune, street: addr.street, details: addr.details, lat: addr.lat, lng: addr.lng };
    const order = (await q.query(
      `insert into orders(company_id,order_no,customer_id,merchant_id,merchant_branch_id,type,scheduled_for,subtotal,delivery_fee,tax_total,total,delivery_address,notes,payment_method,idempotency_key,delivery_code,discount_total)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'cod',$14,$15,$16) returning *`,
      [u.companyId, `ORD-${String(no).padStart(8, '0')}`, u.id, merchantId, branch.id, type, scheduledFor, fromCents(subtotal), fromCents(delivery), fromCents(tax), fromCents(total),
        JSON.stringify(snapshot), d.notes ?? null, key, String(randomInt(0, 10000)).padStart(4, '0'), fromCents(discount)])).rows[0];
    if (promo) await this.promotions.recordRedemption(q, promo.id, order.id, u.id, discount);

    for (const l of priced) {
      let deducted: 'product' | 'variant' | null = null;
      if (l.variant_id && l.v_stock !== null) {
        const r = await q.query('update product_variants set stock_qty = stock_qty - $2 where id=$1 and stock_qty >= $2', [l.variant_id, l.qty]);
        if (!r.rowCount) throw new ConflictException({ code: 'out_of_stock', product: l.pname });
        deducted = 'variant';
      } else if (l.track_stock) {
        const r = await q.query('update products set stock_qty = stock_qty - $2 where id=$1 and stock_qty >= $2', [l.product_id, l.qty]);
        if (!r.rowCount) throw new ConflictException({ code: 'out_of_stock', product: l.pname });
        deducted = 'product';
      }
      await q.query(
        `insert into order_items(order_id,product_id,variant_id,name,unit_price,qty,line_total,stock_deducted) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [order.id, l.product_id, l.variant_id, l.vname ? `${l.pname} - ${l.vname}` : l.pname, fromCents(l.unit), l.qty, fromCents(l.unit * l.qty), deducted]);
    }

    await q.query(`insert into order_events(order_id,from_status,to_status,actor_id,actor_kind) values ($1,null,'pending',$2,'customer')`, [order.id, u.id]);
    const pay = (await q.query(`insert into payments(order_id,provider,amount) values ($1,'cod',$2) returning id`, [order.id, order.total])).rows[0];
    await q.query(`insert into payment_events(payment_id,from_status,to_status,actor_id) values ($1,null,'pending',$2)`, [pay.id, u.id]);
    await q.query('delete from cart_items where cart_id=$1', [cart.id]);
    await q.query('update carts set merchant_id=null where id=$1', [cart.id]);
    // The shop's people are told at once (in the app, and by push on their phone if they turned it on).
    for (const m of (await q.query('select user_id from merchant_users where merchant_id=$1', [merchantId])).rows)
      await this.notifications.notify(q, m.user_id, 'new_order', { order: order.order_no, total: order.total });
    await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'order.placed', entityType: 'order', entityId: order.id, after: { orderNo: order.order_no, total: order.total } });
    return { id: order.id, replayed: false };
  }

  // ================= transitions =================
  async transition(u: AuthUser, orderId: string, to: string, reason?: string) {
    return this.db.tx(async q => {
      const o = (await q.query('select * from orders where id=$1 and company_id=$2 for update', [orderId, u.companyId])).rows[0];
      if (!o) throw new NotFoundException({ code: 'order_not_found' });

      const kinds: string[] = [];
      if (u.type === 'customer' && o.customer_id === u.id) kinds.push('customer');
      if (u.type === 'merchant') {
        const c = await this.merchants.context(u, {}, q).catch(() => null);
        if (c && c.merchantId === o.merchant_id) kinds.push('merchant');
      }
      if (u.type === 'staff' && (await this.authz.scopeFor(u.id, 'orders.manage', q)).company) kinds.push('staff');
      if (!kinds.length && u.type === 'staff') throw new PermissionDenied('orders.manage');
      if (!kinds.length) throw new NotFoundException({ code: 'order_not_found' }); // do not reveal other people's orders

      const rule = await this.status.requireRule(q, u.companyId, o.status, to, kinds);
      await this.status.apply(q, o, to, u.id, rule.actor_kind, reason, rule.requires_reason);
      return { id: o.id, status: to };
    });
  }

  // ================= reads =================
  /** The delivery code is a secret between the customer and the driver: only the customer ever sees it. */
  private async detail(orderId: string, audience: 'customer' | 'merchant' | 'staff') {
    const o = (await this.db.query('select * from orders where id=$1', [orderId])).rows[0];
    const items = (await this.db.query('select name, unit_price, qty, line_total from order_items where order_id=$1 order by id', [orderId])).rows;
    const events = (await this.db.query('select from_status, to_status, actor_kind, reason, created_at from order_events where order_id=$1 order by id', [orderId])).rows;
    const payment = (await this.db.query('select provider, amount, currency, status from payments where order_id=$1', [orderId])).rows[0];
    const parcel = (await this.db.query('select id, tracking_no, status from parcels where order_id=$1', [orderId])).rows[0];
    const tracking = parcel ? (await this.db.query('select status, actor_kind, note, created_at from tracking_events where parcel_id=$1 order by id', [parcel.id])).rows : [];
    const review = (await this.db.query('select rating, comment from order_reviews where order_id=$1', [orderId])).rows[0] ?? null;
    const out: any = { ...o, items, events, payment, parcel: parcel ? { tracking_no: parcel.tracking_no, status: parcel.status } : null, tracking, review };
    if (audience !== 'customer') delete out.delivery_code;
    if (audience === 'merchant') delete out.customer_id;
    return out;
  }

  async getForCustomer(u: AuthUser, id: string) {
    const r = await this.db.query('select 1 from orders where id=$1 and customer_id=$2', [id, u.id]);
    if (!r.rowCount) throw new NotFoundException({ code: 'order_not_found' });
    return this.detail(id, 'customer');
  }
  async listForCustomer(u: AuthUser) {
    return (await this.db.query(`select id, order_no, status, total, currency, created_at from orders where customer_id=$1 order by created_at desc ${pageSql(100)}`, [u.id])).rows;
  }
  async listForMerchant(u: AuthUser, status?: string) {
    const c = await this.merchants.context(u);
    return (await this.db.query(
      `select id, order_no, status, total, currency, scheduled_for, created_at from orders where merchant_id=$1 and ($2::text is null or status=$2) order by created_at desc ${pageSql(100)}`, [c.merchantId, status ?? null])).rows;
  }
  async getForMerchant(u: AuthUser, id: string) {
    const c = await this.merchants.context(u);
    const r = await this.db.query('select 1 from orders where id=$1 and merchant_id=$2', [id, c.merchantId]);
    if (!r.rowCount) throw new NotFoundException({ code: 'order_not_found' });
    return this.detail(id, 'merchant'); // merchants see the delivery address snapshot, not the customer account
  }
  async listForStaff(u: AuthUser, status?: string) {
    await this.authz.assert(u.id, 'orders.read');
    return (await this.db.query(
      `select o.id, o.order_no, o.status, o.total, o.currency, o.merchant_id, m.name as merchant_name, o.created_at from orders o join merchants m on m.id = o.merchant_id where o.company_id=$1 and ($2::text is null or o.status=$2) order by o.created_at desc ${pageSql(200)}`, [u.companyId, status ?? null])).rows;
  }
  async getForStaff(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'orders.read');
    const r = await this.db.query('select 1 from orders where id=$1 and company_id=$2', [id, u.companyId]);
    if (!r.rowCount) throw new NotFoundException({ code: 'order_not_found' });
    return this.detail(id, 'staff');
  }

  async review(u: AuthUser, orderId: string, rating: number, comment?: string) {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new BadRequestException({ code: 'invalid_rating' });
    const o = (await this.db.query(`select id, merchant_id, status from orders where id=$1 and customer_id=$2`, [orderId, u.id])).rows[0];
    if (!o) throw new NotFoundException({ code: 'order_not_found' });
    if (o.status !== 'completed') throw new ConflictException({ code: 'order_not_completed' });
    try {
      await this.db.query('insert into order_reviews(order_id,customer_id,merchant_id,rating,comment) values ($1,$2,$3,$4,$5)', [orderId, u.id, o.merchant_id, rating, comment ?? null]);
    } catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique') || String(e.message).includes('duplicate')) throw new ConflictException({ code: 'already_reviewed' }); throw e; }
    return { ok: true };
  }
}
