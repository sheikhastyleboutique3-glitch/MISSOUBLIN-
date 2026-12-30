import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../identity/auth.service';
import { OrderStatusService } from '../orders/order-status.service';
import { DriversService } from './drivers.service';
import { FinanceOutboxService } from '../accounting/finance-outbox.service';

const MAX_CODE_ATTEMPTS = 5;
type Pos = { lat?: number; lng?: number };

/** Driver-side lifecycle: accept, pick up (parcel scan), deliver (customer code + cash), fail. */
@Injectable()
export class DeliveryService {
  constructor(@Inject(DB) private readonly db: Db, private readonly drivers: DriversService,
    private readonly status: OrderStatusService, private readonly audit: AuditService, private readonly outbox: FinanceOutboxService) {}

  async list(u: AuthUser, history = false) {
    await this.drivers.self(u);
    return (await this.db.query(
      `select a.id, a.status, a.driver_fee, a.assigned_at, o.id as order_id, o.order_no, o.status as order_status, o.total, o.delivery_address, p.tracking_no,
              b.name as pickup_name, b.wilaya as pickup_wilaya, b.commune as pickup_commune, b.street as pickup_street, b.lat as pickup_lat, b.lng as pickup_lng
         from delivery_assignments a join orders o on o.id=a.order_id join parcels p on p.id=a.parcel_id join merchant_branches b on b.id=o.merchant_branch_id
        where a.driver_id=$1 and ($2::boolean or a.status in ('assigned','accepted','picked_up')) order by a.assigned_at desc ${pageSql(100)}`, [u.id, history])).rows;
  }

  /** Locks and returns the driver's own assignment plus its order. Anyone else's assignment looks like it does not exist. */
  private async load(q: Queryable, u: AuthUser, id: string) {
    const a = (await q.query('select * from delivery_assignments where id=$1 and driver_id=$2 for update', [id, u.id])).rows[0];
    if (!a) throw new NotFoundException({ code: 'assignment_not_found' });
    const o = (await q.query('select * from orders where id=$1 for update', [a.order_id])).rows[0];
    return { a, o };
  }

  async accept(u: AuthUser, id: string) {
    await this.drivers.self(u);
    return this.db.tx(async q => {
      const { a } = await this.load(q, u, id);
      if (a.status !== 'assigned') throw new ConflictException({ code: 'invalid_assignment_state' });
      await q.query(`update delivery_assignments set status='accepted', accepted_at=now() where id=$1`, [id]);
      await this.status.trackingEvent(q, a.parcel_id, 'driver_accepted', u.id, 'driver');
      return { id, status: 'accepted' };
    });
  }

  async decline(u: AuthUser, id: string, reason: string) {
    await this.drivers.self(u);
    if (!reason || reason.trim().length < 3) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const { a } = await this.load(q, u, id);
      if (!['assigned', 'accepted'].includes(a.status)) throw new ConflictException({ code: 'invalid_assignment_state' });
      await q.query(`update delivery_assignments set status='declined', failure_reason=$2, completed_at=now() where id=$1`, [id, reason]);
      await q.query(`update parcels set status='created' where id=$1`, [a.parcel_id]);
      await this.status.trackingEvent(q, a.parcel_id, 'driver_declined', u.id, 'driver', { note: reason });
      return { id, status: 'declined' };
    });
  }

  /** Scanning the parcel's tracking number proves the driver took the right parcel. */
  async pickup(u: AuthUser, id: string, scannedTrackingNo: string, pos: Pos = {}) {
    await this.drivers.self(u);
    return this.db.tx(async q => {
      const { a, o } = await this.load(q, u, id);
      if (a.status !== 'accepted') throw new ConflictException({ code: 'invalid_assignment_state' });
      const parcel = (await q.query('select tracking_no from parcels where id=$1', [a.parcel_id])).rows[0];
      if (parcel.tracking_no !== scannedTrackingNo.trim().toUpperCase()) throw new BadRequestException({ code: 'wrong_parcel' });
      if (o.status !== 'ready') throw new ConflictException({ code: 'order_not_ready' });
      const rule = await this.status.requireRule(q, o.company_id, o.status, 'out_for_delivery', ['driver']);
      await this.status.apply(q, o, 'out_for_delivery', u.id, rule.actor_kind);
      await q.query(`update delivery_assignments set status='picked_up', picked_up_at=now() where id=$1`, [id]);
      await q.query(`update parcels set status='picked_up' where id=$1`, [a.parcel_id]);
      await this.status.trackingEvent(q, a.parcel_id, 'picked_up', u.id, 'driver', pos);
      return { id, status: 'picked_up' };
    });
  }

  /** Delivery needs the customer's code. Cash is recorded as collected only here, never assumed. */
  async deliver(u: AuthUser, id: string, code: string, pos: Pos = {}) {
    await this.drivers.self(u);
    // Take one attempt atomically BEFORE comparing: parallel guesses cannot all read the same counter and exceed the limit.
    const claim = await this.db.query('update delivery_assignments set code_attempts = code_attempts + 1 where id=$1 and driver_id=$2 and code_attempts < $3 returning id', [id, u.id, MAX_CODE_ATTEMPTS]);
    if (!claim.rowCount && ((await this.db.query('select 1 from delivery_assignments where id=$1 and driver_id=$2 and code_attempts >= $3', [id, u.id, MAX_CODE_ATTEMPTS])).rowCount)) throw new ForbiddenException({ code: 'delivery_code_locked' });
    const result = await this.db.tx(async q => {
      const { a, o } = await this.load(q, u, id);
      if (a.status !== 'picked_up' || o.status !== 'out_for_delivery') throw new ConflictException({ code: 'invalid_assignment_state' });
      if (o.delivery_code !== code) {
        // Committed separately below: a rolled-back attempt counter would allow unlimited guessing.
        return { wrong: true as const };
      }
      const rule = await this.status.requireRule(q, o.company_id, o.status, 'delivered', ['driver']);
      await this.status.apply(q, o, 'delivered', u.id, rule.actor_kind);
      const pay = (await q.query(`update payments set status='collected', updated_at=now() where order_id=$1 and status='pending' returning id, amount`, [o.id])).rows[0];
      if (!pay) throw new ConflictException({ code: 'payment_not_pending' });
      await q.query(`insert into payment_events(payment_id,from_status,to_status,actor_id) values ($1,'pending','collected',$2)`, [pay.id, u.id]);
      await q.query('insert into cod_collections(payment_id,order_id,driver_id,amount) values ($1,$2,$3,$4)', [pay.id, o.id, u.id, pay.amount]);
      await this.outbox.enqueue(q, o.company_id, 'order_completed', o.id, { at: new Date().toISOString() }); // the accountant posts it; nothing is lost if accounts are not set up yet
      await this.status.apply(q, { ...o, status: 'delivered' }, 'completed', null, 'system');
      await q.query(`update delivery_assignments set status='delivered', completed_at=now() where id=$1`, [id]);
      await q.query(`update parcels set status='delivered' where id=$1`, [a.parcel_id]);
      await this.status.trackingEvent(q, a.parcel_id, 'delivered', u.id, 'driver', pos);
      await this.audit.log(q, { companyId: o.company_id, actorId: u.id, action: 'delivery.completed', entityType: 'order', entityId: o.id, after: { cashCollected: pay.amount } });
      return { wrong: false as const, id, status: 'delivered', cashCollected: pay.amount };
    });
    if (result.wrong) {
      throw new BadRequestException({ code: 'invalid_delivery_code' });
    }
    return result;
  }

  async fail(u: AuthUser, id: string, reason: string, pos: Pos = {}) {
    await this.drivers.self(u);
    return this.db.tx(async q => {
      const { a, o } = await this.load(q, u, id);
      if (a.status !== 'picked_up' || o.status !== 'out_for_delivery') throw new ConflictException({ code: 'invalid_assignment_state' });
      const rule = await this.status.requireRule(q, o.company_id, o.status, 'delivery_failed', ['driver']);
      await this.status.apply(q, o, 'delivery_failed', u.id, rule.actor_kind, reason, rule.requires_reason);
      await q.query(`update delivery_assignments set status='failed', failure_reason=$2, completed_at=now() where id=$1`, [id, reason]);
      await q.query(`update parcels set status='failed' where id=$1`, [a.parcel_id]);
      await this.status.trackingEvent(q, a.parcel_id, 'delivery_failed', u.id, 'driver', { ...pos, note: reason });
      return { id, status: 'failed' };
    });
  }

  /** Cash the driver holds and has not yet handed to finance. */
  async cashBalance(u: AuthUser) {
    await this.drivers.self(u);
    const r = (await this.db.query(`select coalesce(sum(amount),0)::text as unsettled, count(*)::int as deliveries from cod_collections where driver_id=$1 and settled_at is null`, [u.id])).rows[0];
    return r;
  }
}
