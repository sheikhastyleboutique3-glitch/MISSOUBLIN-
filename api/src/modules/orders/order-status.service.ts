import { NotificationsService } from '../notifications/notifications.service';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Db, DB, Queryable } from '../../db/db';
import { AuditService } from '../audit/audit.service';

const CUSTOMER_NEWS: Record<string, string> = { accepted: 'order_accepted', out_for_delivery: 'order_on_the_way', delivered: 'order_delivered', rejected: 'order_rejected', cancelled: 'order_cancelled', delivery_failed: 'order_delivery_failed' };
const RESTORE_STOCK_ON = new Set(['cancelled', 'rejected']);
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Random, non-sequential tracking number (10 symbols, ~50 bits) so numbers cannot be guessed or enumerated. */
export function newTrackingNo(): string {
  const b = randomBytes(10); let s = '';
  for (const x of b) s += CROCKFORD[x & 31];
  return `MSB-${s}`;
}

/** Single place where an order changes status. Every path (customer, merchant, staff, driver, system) goes through apply(). */
@Injectable()
export class OrderStatusService {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  async requireRule(q: Queryable, companyId: string, from: string, to: string, kinds: string[]) {
    const rule = (await q.query(
      `select actor_kind, requires_reason from order_transitions where company_id=$1 and from_status=$2 and to_status=$3 and actor_kind = any($4::text[])`,
      [companyId, from, to, kinds])).rows[0];
    if (!rule) throw new ConflictException({ code: 'invalid_transition', from, to });
    return rule as { actor_kind: string; requires_reason: boolean };
  }

  async trackingEvent(q: Queryable, parcelId: string, status: string, actorId: string | null, kind: string, extra: { lat?: number; lng?: number; note?: string } = {}) {
    await q.query('insert into tracking_events(parcel_id,status,actor_id,actor_kind,lat,lng,note) values ($1,$2,$3,$4,$5,$6,$7)',
      [parcelId, status, actorId, kind, extra.lat ?? null, extra.lng ?? null, extra.note ?? null]);
  }

  async apply(q: Queryable, o: { id: string; company_id: string; status: string }, to: string, actorId: string | null, kind: string, reason?: string, needReason = false) {
    if (needReason && (!reason || reason.trim().length < 3)) throw new BadRequestException({ code: 'reason_required' });
    await q.query('update orders set status=$2 where id=$1', [o.id, to]);
    await q.query('insert into order_events(order_id,from_status,to_status,actor_id,actor_kind,reason) values ($1,$2,$3,$4,$5,$6)', [o.id, o.status, to, actorId, kind, reason ?? null]);
    // The customer hears about the steps that matter to them; not about what they did themselves.
    const tell = CUSTOMER_NEWS[to];
    if (tell && kind !== 'customer') { const r = (await q.query('select customer_id, order_no from orders where id=$1', [o.id])).rows[0]; if (r) await this.notifications.notify(q, r.customer_id, tell, { order: r.order_no }); }

    if (to === 'accepted') {
      const exists = (await q.query('select id from parcels where order_id=$1', [o.id])).rows[0];
      if (!exists) {
        const p = (await q.query('insert into parcels(order_id,tracking_no) values ($1,$2) returning id', [o.id, newTrackingNo()])).rows[0];
        await this.trackingEvent(q, p.id, 'created', actorId, kind);
      }
    }
    if (o.status === 'delivery_failed' && to === 'ready') {
      await q.query(`update parcels set status='created' where order_id=$1`, [o.id]);
      const p = (await q.query('select id from parcels where order_id=$1', [o.id])).rows[0];
      if (p) await this.trackingEvent(q, p.id, 'returned_to_merchant', actorId, kind, { note: reason });
    }
    if (RESTORE_STOCK_ON.has(to)) {
      const items = (await q.query('select product_id, variant_id, qty, stock_deducted from order_items where order_id=$1', [o.id])).rows;
      for (const i of items) {
        if (i.stock_deducted === 'variant') await q.query('update product_variants set stock_qty = stock_qty + $2 where id=$1', [i.variant_id, i.qty]);
        else if (i.stock_deducted === 'product') await q.query('update products set stock_qty = stock_qty + $2 where id=$1', [i.product_id, i.qty]);
      }
      const pay = (await q.query(`update payments set status='void', updated_at=now() where order_id=$1 and status='pending' returning id`, [o.id])).rows[0];
      if (pay) await q.query(`insert into payment_events(payment_id,from_status,to_status,actor_id) values ($1,'pending','void',$2)`, [pay.id, actorId]);
      await q.query(`update delivery_assignments set status='cancelled', completed_at=now() where order_id=$1 and status in ('assigned','accepted','picked_up')`, [o.id]);
      // The coupon (or loyalty voucher) used on this order is given back: it counts again towards neither the total nor the customer's limit.
      const rel = (await q.query(`insert into promotion_redemption_releases(redemption_id, order_status) select id, $2 from promotion_redemptions where order_id=$1 on conflict do nothing returning redemption_id`, [o.id, to])).rows[0];
      if (rel) await q.query(`update promotions set used_count = used_count - 1 where id = (select promotion_id from promotion_redemptions where id=$1) and used_count > 0`, [rel.redemption_id]);
      const p = (await q.query(`update parcels set status='cancelled' where order_id=$1 and status <> 'cancelled' returning id`, [o.id])).rows[0];
      if (p) await this.trackingEvent(q, p.id, 'cancelled', actorId, kind, { note: reason });
    }
    await this.audit.log(q, { companyId: o.company_id, actorId, action: 'order.status', entityType: 'order', entityId: o.id, before: { status: o.status }, after: { status: to }, reason });
  }
}
