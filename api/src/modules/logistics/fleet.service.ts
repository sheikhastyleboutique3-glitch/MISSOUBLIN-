import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

const dup = (e: any) => e.code === '23505' || String(e.message).includes('unique') || String(e.message).includes('duplicate');

@Injectable()
export class FleetService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  async createVehicle(a: AuthUser, d: { type: string; plate: string; makeModel?: string; mileageKm?: number }) {
    await this.authz.assert(a.id, 'fleet.manage');
    return this.db.tx(async q => {
      let v;
      try { v = (await q.query('insert into vehicles(company_id,type,plate,make_model,mileage_km) values ($1,$2,$3,$4,$5) returning *', [a.companyId, d.type, d.plate.trim().toUpperCase(), d.makeModel ?? null, d.mileageKm ?? 0])).rows[0]; }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_plate' }); throw e; }
      await this.audit.log(q, { companyId: a.companyId, actorId: a.id, action: 'vehicle.create', entityType: 'vehicle', entityId: v.id, after: v });
      return v;
    });
  }

  private async own(a: AuthUser, id: string) {
    const v = (await this.db.query('select * from vehicles where id=$1 and company_id=$2', [id, a.companyId])).rows[0];
    if (!v) throw new NotFoundException({ code: 'vehicle_not_found' });
    return v;
  }

  async addDocument(a: AuthUser, vehicleId: string, d: { kind: string; number?: string; expiresOn: string }) {
    await this.authz.assert(a.id, 'fleet.manage'); await this.own(a, vehicleId);
    return (await this.db.query('insert into vehicle_documents(vehicle_id,kind,number,expires_on) values ($1,$2,$3,$4) returning *', [vehicleId, d.kind, d.number ?? null, d.expiresOn])).rows[0];
  }

  /** Documents already expired or expiring within `days`. Feeds the reminder workflow in a later phase. */
  async expiring(a: AuthUser, days: number) {
    await this.authz.assert(a.id, 'fleet.read');
    return (await this.db.query(
      `select v.id as vehicle_id, v.plate, d.kind, d.number, d.expires_on, (d.expires_on < current_date) as expired
         from vehicle_documents d join vehicles v on v.id=d.vehicle_id
        where v.company_id=$1 and v.status <> 'retired' and d.expires_on <= current_date + $2::int
          and d.expires_on = (select max(d2.expires_on) from vehicle_documents d2 where d2.vehicle_id=d.vehicle_id and d2.kind=d.kind)
        order by d.expires_on`, [a.companyId, days])).rows;
  }

  async assignDriver(a: AuthUser, vehicleId: string, driverId: string) {
    await this.authz.assert(a.id, 'fleet.manage'); const v = await this.own(a, vehicleId);
    if (v.status !== 'active') throw new ConflictException({ code: 'vehicle_not_active' });
    return this.db.tx(async q => {
      const d = (await q.query('select user_id from drivers where user_id=$1 and company_id=$2', [driverId, a.companyId])).rows[0];
      if (!d) throw new NotFoundException({ code: 'driver_not_found' });
      try { await q.query('insert into vehicle_assignments(vehicle_id,driver_id) values ($1,$2)', [vehicleId, driverId]); }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'vehicle_or_driver_already_assigned' }); throw e; }
      await this.audit.log(q, { companyId: a.companyId, actorId: a.id, action: 'vehicle.assigned', entityType: 'vehicle', entityId: vehicleId, after: { driverId } });
      return { vehicleId, driverId };
    });
  }

  async releaseDriver(a: AuthUser, vehicleId: string) {
    await this.authz.assert(a.id, 'fleet.manage'); await this.own(a, vehicleId);
    const r = await this.db.query('update vehicle_assignments set to_date=current_date where vehicle_id=$1 and to_date is null', [vehicleId]);
    if (!r.rowCount) throw new NotFoundException({ code: 'no_open_assignment' });
  }

  async addMaintenance(a: AuthUser, vehicleId: string, d: { kind: string; cost: number; odometerKm?: number; notes?: string }) {
    await this.authz.assert(a.id, 'fleet.manage'); await this.own(a, vehicleId);
    return this.db.tx(async q => {
      const r = (await q.query('insert into maintenance_records(vehicle_id,kind,cost,odometer_km,notes,created_by) values ($1,$2,$3,$4,$5,$6) returning *', [vehicleId, d.kind, d.cost, d.odometerKm ?? null, d.notes ?? null, a.id])).rows[0];
      if (d.odometerKm !== undefined) await q.query('update vehicles set mileage_km = greatest(mileage_km, $2) where id=$1', [vehicleId, d.odometerKm]);
      return r;
    });
  }

  /** Total recorded cost per vehicle by kind. Cost per delivery needs the vehicle-to-delivery link, which is not modeled yet. */
  async costs(a: AuthUser, vehicleId: string) {
    await this.authz.assert(a.id, 'fleet.read'); await this.own(a, vehicleId);
    const rows = (await this.db.query(`select kind, count(*)::int as records, sum(cost)::text as total from maintenance_records where vehicle_id=$1 group by kind order by kind`, [vehicleId])).rows;
    const total = (await this.db.query(`select coalesce(sum(cost),0)::text as t from maintenance_records where vehicle_id=$1`, [vehicleId])).rows[0].t;
    return { byKind: rows, total };
  }
}
