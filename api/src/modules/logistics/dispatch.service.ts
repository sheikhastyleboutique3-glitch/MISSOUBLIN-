import { NotificationsService } from '../notifications/notifications.service';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { toCents } from '../../common/money';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';
import { OrderStatusService } from '../orders/order-status.service';

const ASSIGNABLE = ['accepted', 'preparing', 'ready'];

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface Candidate { driverId: string; zoneMatch: boolean; distanceKm: number | null; active: number; vehicleType: string }
/**
 * Ranking: same delivery zone first, then nearest to the pickup branch (unknown distance last), then fewest active deliveries, then id for stability.
 * Not modeled yet (no data): parcel size/vehicle capacity and estimated travel time.
 */
export function rank(c: Candidate[]): Candidate[] {
  return [...c].sort((a, b) =>
    Number(b.zoneMatch) - Number(a.zoneMatch)
    || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)
    || a.active - b.active
    || a.driverId.localeCompare(b.driverId));
}

@Injectable()
export class DispatchService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly settings: SettingsService, private readonly status: OrderStatusService, private readonly notifications: NotificationsService) {}

  private async candidates(q: Queryable, companyId: string, order: { id: string; delivery_address: any; merchant_branch_id: string }): Promise<Candidate[]> {
    const branch = (await q.query('select lat,lng from merchant_branches where id=$1', [order.merchant_branch_id])).rows[0];
    const zones = (await q.query('select id, wilayas from delivery_zones where company_id=$1 and active', [companyId])).rows;
    const zoneIds = new Set(zones.filter((z: any) => (z.wilayas as string[]).includes(order.delivery_address.wilaya)).map((z: any) => z.id));
    const rows = (await q.query(
      `select d.user_id, d.vehicle_type, d.zone_id, d.last_lat, d.last_lng, d.max_active,
              (select count(*)::int from delivery_assignments a where a.driver_id=d.user_id and a.status in ('assigned','accepted','picked_up')) as active
         from drivers d join users u on u.id=d.user_id
        where d.company_id=$1 and d.status='approved' and d.availability='available' and u.status='active'`, [companyId])).rows;
    return rows.filter((r: any) => r.active < r.max_active).map((r: any) => ({
      driverId: r.user_id, vehicleType: r.vehicle_type, active: r.active, zoneMatch: !!r.zone_id && zoneIds.has(r.zone_id),
      distanceKm: branch?.lat != null && r.last_lat != null ? haversineKm({ lat: Number(branch.lat), lng: Number(branch.lng) }, { lat: Number(r.last_lat), lng: Number(r.last_lng) }) : null,
    }));
  }

  /** Dispatch board: what needs attention right now. */
  async board(actor: AuthUser) {
    await this.authz.assert(actor.id, 'dispatch.read');
    const pickupMin = await this.settings.getValue<number>(this.db, actor.companyId, 'logistics.pickup_delay_min');
    const deliveryMin = await this.settings.getValue<number>(this.db, actor.companyId, 'logistics.delivery_delay_min');
    const unassigned = (await this.db.query(
      `select o.id, o.order_no, o.status, o.delivery_address->>'wilaya' as wilaya, o.created_at from orders o
        where o.company_id=$1 and o.status in ('accepted','preparing','ready')
          and not exists (select 1 from delivery_assignments a where a.order_id=o.id and a.status in ('assigned','accepted','picked_up')) order by o.created_at`, [actor.companyId])).rows;
    const drivers = (await this.db.query(
      `select d.user_id, u.full_name, d.availability, d.zone_id,
              (select count(*)::int from delivery_assignments a where a.driver_id=d.user_id and a.status in ('assigned','accepted','picked_up')) as active
         from drivers d join users u on u.id=d.user_id where d.company_id=$1 and d.status='approved' order by u.full_name`, [actor.companyId])).rows;
    const delayed = (await this.db.query(
      `select a.id as assignment_id, o.order_no, a.status, a.driver_id,
              case when a.status in ('assigned','accepted') then 'pickup_delay' else 'delivery_delay' end as kind
         from delivery_assignments a join orders o on o.id=a.order_id
        where o.company_id=$1 and ((a.status in ('assigned','accepted') and a.assigned_at < now() - ($2 || ' minutes')::interval)
                                or (a.status='picked_up' and a.picked_up_at < now() - ($3 || ' minutes')::interval))`,
      [actor.companyId, String(pickupMin), String(deliveryMin)])).rows;
    const failed = (await this.db.query(`select id, order_no from orders where company_id=$1 and status='delivery_failed' order by created_at`, [actor.companyId])).rows;
    return { unassigned, drivers, delayed, failed };
  }

  async suggest(actor: AuthUser, orderId: string) {
    await this.authz.assert(actor.id, 'dispatch.read');
    const o = (await this.db.query('select id, delivery_address, merchant_branch_id from orders where id=$1 and company_id=$2', [orderId, actor.companyId])).rows[0];
    if (!o) throw new NotFoundException({ code: 'order_not_found' });
    return rank(await this.candidates(this.db, actor.companyId, o));
  }

  async autoAssign(actor: AuthUser, orderId: string) {
    return this.assign(actor, orderId, undefined, undefined);
  }

  /** driverId omitted = automatic. A manual choice that differs from the top suggestion needs a recorded reason. */
  async assign(actor: AuthUser, orderId: string, driverId?: string, reason?: string) {
    await this.authz.assert(actor.id, 'dispatch.manage');
    return this.db.tx(async q => {
      const o = (await q.query('select * from orders where id=$1 and company_id=$2 for update', [orderId, actor.companyId])).rows[0];
      if (!o) throw new NotFoundException({ code: 'order_not_found' });
      if (!ASSIGNABLE.includes(o.status)) throw new ConflictException({ code: 'order_not_assignable', status: o.status });
      if ((await q.query(`select 1 from delivery_assignments where order_id=$1 and status in ('assigned','accepted','picked_up')`, [o.id])).rowCount) throw new ConflictException({ code: 'already_assigned' });
      const parcel = (await q.query('select id from parcels where order_id=$1', [o.id])).rows[0];
      if (!parcel) throw new ConflictException({ code: 'order_not_assignable', status: o.status });

      const ranked = rank(await this.candidates(q, actor.companyId, o));
      let chosen: Candidate | undefined; let mode: 'auto' | 'manual' = 'auto';
      if (!driverId) {
        chosen = ranked[0];
        if (!chosen) throw new ConflictException({ code: 'no_driver_available' });
      } else {
        mode = 'manual';
        chosen = ranked.find(c => c.driverId === driverId);
        if (!chosen) throw new ConflictException({ code: 'driver_not_eligible' }); // offline, suspended, not approved, or at capacity
        if (ranked[0].driverId !== driverId && (!reason || reason.trim().length < 3)) throw new BadRequestException({ code: 'override_reason_required' });
      }
      const fee = toCents(await this.settings.getValue<number>(q, actor.companyId, 'logistics.driver_fee_dzd')) / 100;
      const a = (await q.query(
        `insert into delivery_assignments(order_id,parcel_id,driver_id,mode,assigned_by,override_reason,decision_note,driver_fee) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
        [o.id, parcel.id, chosen.driverId, mode, actor.id, mode === 'manual' && ranked[0].driverId !== chosen.driverId ? reason : null,
          JSON.stringify({ ranking: ranked.map(r => ({ driverId: r.driverId, zoneMatch: r.zoneMatch, distanceKm: r.distanceKm && Math.round(r.distanceKm * 10) / 10, active: r.active })) }), fee.toFixed(2)])).rows[0];
      await q.query(`update parcels set status='assigned' where id=$1`, [parcel.id]);
      await this.status.trackingEvent(q, parcel.id, 'assigned', actor.id, 'staff', { note: mode });
      await this.notifications.notify(q, chosen.driverId, 'new_job', { order: o.order_no });
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'delivery.assigned', entityType: 'order', entityId: o.id, after: { driverId: chosen.driverId, mode }, reason });
      return a;
    });
  }

  async cancel(actor: AuthUser, assignmentId: string, reason: string) {
    await this.authz.assert(actor.id, 'dispatch.manage');
    if (!reason || reason.trim().length < 3) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const a = (await q.query(
        `select a.* from delivery_assignments a join orders o on o.id=a.order_id where a.id=$1 and o.company_id=$2 for update of a`, [assignmentId, actor.companyId])).rows[0];
      if (!a) throw new NotFoundException({ code: 'assignment_not_found' });
      if (!['assigned', 'accepted'].includes(a.status)) throw new ConflictException({ code: 'assignment_not_cancellable' }); // once picked up it is the driver's parcel
      await q.query(`update delivery_assignments set status='cancelled', completed_at=now() where id=$1`, [a.id]);
      await q.query(`update parcels set status='created' where id=$1`, [a.parcel_id]);
      await this.status.trackingEvent(q, a.parcel_id, 'unassigned', actor.id, 'staff', { note: reason });
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'delivery.unassigned', entityType: 'order', entityId: a.order_id, before: { driverId: a.driver_id }, reason });
      return { id: a.id, status: 'cancelled' };
    });
  }
}
