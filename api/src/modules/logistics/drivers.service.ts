import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { hashPassword } from '../../common/password';
import { normalizePhone } from '../../common/phone';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

@Injectable()
export class DriversService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  async register(d: { fullName: string; phone: string; email?: string; password: string; vehicleType: string }) {
    const phone = normalizePhone(d.phone);
    if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    if (d.password.length < 12) throw new BadRequestException({ code: 'weak_password' });
    const company = (await this.db.query('select id from companies order by created_at limit 1')).rows[0];
    if (!company) throw new BadRequestException({ code: 'not_configured' });
    const hash = await hashPassword(d.password);
    return this.db.tx(async q => {
      let uid: string;
      try {
        uid = (await q.query(`insert into users(company_id,email,phone,full_name,password_hash,user_type) values ($1,$2,$3,$4,$5,'driver') returning id`,
          [company.id, d.email?.trim().toLowerCase() ?? null, phone, d.fullName, hash])).rows[0].id;
      } catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'account_exists' }); throw e; }
      await q.query('insert into drivers(user_id,company_id,vehicle_type) values ($1,$2,$3)', [uid, company.id, d.vehicleType]);
      await this.audit.log(q, { companyId: company.id, actorId: uid, action: 'driver.registered', entityType: 'driver', entityId: uid, after: { vehicleType: d.vehicleType } });
      return { id: uid, status: 'pending' };
    });
  }

  /** The driver profile of the signed-in driver. `approved` limits to drivers staff have approved. */
  async self(u: AuthUser, opts: { approved?: boolean } = {}, q: Queryable = this.db) {
    if (u.type !== 'driver') throw new ForbiddenException({ code: 'wrong_account_type' });
    const d = (await q.query('select * from drivers where user_id=$1', [u.id])).rows[0];
    if (!d) throw new ForbiddenException({ code: 'no_driver_profile' });
    if (opts.approved !== false && d.status !== 'approved') throw new ForbiddenException({ code: 'driver_not_approved' });
    return d;
  }

  async me(u: AuthUser) { return this.self(u, { approved: false }); }

  async setAvailability(u: AuthUser, availability: 'offline' | 'available') {
    await this.self(u);
    await this.db.query('update drivers set availability=$2 where user_id=$1', [u.id, availability]);
    return { availability };
  }

  /** Only the latest position is kept, no history: we collect the minimum location data needed for dispatch. */
  async setLocation(u: AuthUser, lat: number, lng: number) {
    await this.self(u);
    await this.db.query('update drivers set last_lat=$2,last_lng=$3,last_seen_at=now() where user_id=$1', [u.id, lat, lng]);
  }

  // ---- staff ----
  async createZone(actor: AuthUser, d: { name: string; wilayas: string[] }) {
    await this.authz.assert(actor.id, 'dispatch.manage');
    return this.db.tx(async q => {
      let z;
      try { z = (await q.query('insert into delivery_zones(company_id,name,wilayas) values ($1,$2,$3) returning *', [actor.companyId, d.name, JSON.stringify(d.wilayas)])).rows[0]; }
      catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'duplicate_zone' }); throw e; }
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'zone.create', entityType: 'zone', entityId: z.id, after: z });
      return z;
    });
  }

  async list(actor: AuthUser, status?: string) {
    await this.authz.assert(actor.id, 'drivers.read');
    return (await this.db.query(
      `select d.user_id, u.full_name, u.phone, d.vehicle_type, d.status, d.availability, d.zone_id, d.max_active, d.last_seen_at,
              (select count(*)::int from delivery_assignments a where a.driver_id=d.user_id and a.status in ('assigned','accepted','picked_up')) as active_deliveries
         from drivers d join users u on u.id=d.user_id where d.company_id=$1 and ($2::text is null or d.status=$2) order by u.full_name`, [actor.companyId, status ?? null])).rows;
  }

  async decide(actor: AuthUser, driverId: string, status: 'approved' | 'rejected' | 'suspended', reason: string, opts: { zoneId?: string; maxActive?: number } = {}) {
    await this.authz.assert(actor.id, 'drivers.decide');
    return this.db.tx(async q => {
      const before = (await q.query('select * from drivers where user_id=$1 and company_id=$2 for update', [driverId, actor.companyId])).rows[0];
      if (!before) throw new NotFoundException({ code: 'driver_not_found' });
      const ok: Record<string, string[]> = { pending: ['approved', 'rejected'], approved: ['suspended'], suspended: ['approved'], rejected: [] };
      if (!ok[before.status].includes(status)) throw new BadRequestException({ code: 'invalid_driver_transition' });
      if (opts.zoneId && !(await q.query('select 1 from delivery_zones where id=$1 and company_id=$2', [opts.zoneId, actor.companyId])).rowCount) throw new BadRequestException({ code: 'unknown_zone' });
      const after = (await q.query(
        `update drivers set status=$2,status_reason=$3,decided_by=$4,decided_at=now(),zone_id=coalesce($5,zone_id),max_active=coalesce($6,max_active),
           availability = case when $2 = 'approved' then availability else 'offline' end where user_id=$1 returning *`,
        [driverId, status, reason, actor.id, opts.zoneId ?? null, opts.maxActive ?? null])).rows[0];
      if (status === 'suspended') await q.query('update sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [driverId]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: `driver.${status}`, entityType: 'driver', entityId: driverId, before, after, reason });
      return after;
    });
  }
}
