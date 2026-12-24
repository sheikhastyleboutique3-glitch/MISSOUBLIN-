import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Queryable } from '../../db/db';
import { fromMilli, toMilli } from '../../common/qty';

export type MoveKind = 'receipt' | 'return' | 'issue' | 'transfer_out' | 'transfer_in' | 'damage' | 'missing' | 'correction' | 'count_adjust';
export interface Place { warehouseId: string; locationId?: string | null }
export interface Consumed { lotId: string; qty: string; unitCost: string; batchNo: string | null; expiresOn: string | null; locationId: string | null }

/**
 * The only code that changes stock. Rules enforced here:
 * - quantity never goes below zero (conditional updates + CHECK constraint);
 * - every change writes an append-only movement with source, destination, quantity, user and reason;
 * - issues and transfers consume the earliest-expiring lot first (FEFO) and never touch expired lots.
 */
@Injectable()
export class StockEngine {
  async item(q: Queryable, companyId: string, itemId: string) {
    const i = (await q.query('select * from inventory_items where id=$1 and company_id=$2', [itemId, companyId])).rows[0];
    if (!i) throw new NotFoundException({ code: 'item_not_found' });
    return i;
  }

  async warehouse(q: Queryable, companyId: string, id: string) {
    const w = (await q.query('select * from warehouses where id=$1 and company_id=$2', [id, companyId])).rows[0];
    if (!w) throw new NotFoundException({ code: 'warehouse_not_found' });
    return w;
  }

  private async checkLocation(q: Queryable, warehouseId: string, locationId?: string | null) {
    if (!locationId) return;
    if (!(await q.query('select 1 from storage_locations where id=$1 and warehouse_id=$2', [locationId, warehouseId])).rowCount) throw new BadRequestException({ code: 'unknown_location' });
  }

  async movement(q: Queryable, m: { companyId: string; itemId: string; lotId: string | null; kind: MoveKind; from?: Place; to?: Place; qtyMilli: number; unitCost: string; reason: string; userId: string; refType?: string; refId?: string }) {
    await q.query(
      `insert into stock_movements(company_id,item_id,lot_id,kind,from_warehouse_id,from_location_id,to_warehouse_id,to_location_id,qty,unit_cost,reason,ref_type,ref_id,user_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [m.companyId, m.itemId, m.lotId, m.kind, m.from?.warehouseId ?? null, m.from?.locationId ?? null, m.to?.warehouseId ?? null, m.to?.locationId ?? null,
        fromMilli(m.qtyMilli), m.unitCost, m.reason, m.refType ?? null, m.refId ?? null, m.userId]);
  }

  /** Adds quantity to the matching lot, creating it if needed. */
  async addToLot(q: Queryable, l: { warehouseId: string; locationId?: string | null; itemId: string; batchNo?: string | null; expiresOn?: string | null; unitCost: string; qtyMilli: number }): Promise<string> {
    const found = (await q.query(
      `select id from stock_lots where warehouse_id=$1 and item_id=$2 and location_id is not distinct from $3::uuid and coalesce(batch_no,'')=coalesce($4,'')
          and coalesce(expires_on, date '9999-12-31') = coalesce($5::date, date '9999-12-31') and unit_cost=$6 for update`,
      [l.warehouseId, l.itemId, l.locationId ?? null, l.batchNo ?? null, l.expiresOn ?? null, l.unitCost])).rows[0];
    if (found) { await q.query('update stock_lots set qty = qty + $2 where id=$1', [found.id, fromMilli(l.qtyMilli)]); return found.id; }
    return (await q.query(
      'insert into stock_lots(warehouse_id,item_id,location_id,batch_no,expires_on,unit_cost,qty) values ($1,$2,$3,$4,$5,$6,$7) returning id',
      [l.warehouseId, l.itemId, l.locationId ?? null, l.batchNo ?? null, l.expiresOn ?? null, l.unitCost, fromMilli(l.qtyMilli)])).rows[0].id;
  }

  async receive(q: Queryable, r: { companyId: string; userId: string; to: Place; itemId: string; qtyMilli: number; unitCost: string; batchNo?: string; expiresOn?: string; kind: 'receipt' | 'return'; reason: string; refType?: string; refId?: string }) {
    if (r.qtyMilli <= 0) throw new BadRequestException({ code: 'invalid_quantity' });
    const item = await this.item(q, r.companyId, r.itemId); await this.warehouse(q, r.companyId, r.to.warehouseId);
    await this.checkLocation(q, r.to.warehouseId, r.to.locationId);
    if (item.track_batches && !r.batchNo) throw new BadRequestException({ code: 'batch_required' });
    if (item.track_expiry && !r.expiresOn) throw new BadRequestException({ code: 'expiry_required' });
    if (r.expiresOn && r.expiresOn < new Date().toISOString().slice(0, 10)) throw new BadRequestException({ code: 'already_expired' });
    const lotId = await this.addToLot(q, { warehouseId: r.to.warehouseId, locationId: r.to.locationId, itemId: r.itemId, batchNo: r.batchNo, expiresOn: r.expiresOn, unitCost: r.unitCost, qtyMilli: r.qtyMilli });
    await this.movement(q, { companyId: r.companyId, itemId: r.itemId, lotId, kind: r.kind, to: r.to, qtyMilli: r.qtyMilli, unitCost: r.unitCost, reason: r.reason, userId: r.userId, refType: r.refType, refId: r.refId });
    return lotId;
  }

  /** Takes quantity out of a warehouse. Without lotId it takes from the earliest-expiring non-expired lots. */
  async consume(q: Queryable, c: { companyId: string; userId: string; from: Place; itemId: string; qtyMilli: number; lotId?: string; kind: MoveKind; reason: string; allowExpired?: boolean; to?: Place; refType?: string; refId?: string; skipMovement?: boolean }): Promise<Consumed[]> {
    if (c.qtyMilli <= 0) throw new BadRequestException({ code: 'invalid_quantity' });
    await this.item(q, c.companyId, c.itemId); await this.warehouse(q, c.companyId, c.from.warehouseId);
    const lots = (await q.query(
      `select id, qty, unit_cost, batch_no, expires_on::text as expires_on, location_id from stock_lots
        where warehouse_id=$1 and item_id=$2 and qty > 0 and ($3::uuid is null or id=$3)
          and ($4::boolean or expires_on is null or expires_on >= current_date)
        order by expires_on nulls last, created_at, id for update`,
      [c.from.warehouseId, c.itemId, c.lotId ?? null, !!c.allowExpired])).rows;
    const available = lots.reduce((s: number, l: any) => s + toMilli(l.qty), 0);
    if (available < c.qtyMilli) throw new ConflictException({ code: 'insufficient_stock', available: fromMilli(available) });
    let left = c.qtyMilli; const out: Consumed[] = [];
    for (const l of lots) {
      if (left === 0) break;
      const take = Math.min(left, toMilli(l.qty));
      const r = await q.query('update stock_lots set qty = qty - $2 where id=$1 and qty >= $2', [l.id, fromMilli(take)]);
      if (!r.rowCount) throw new ConflictException({ code: 'insufficient_stock' });
      left -= take;
      out.push({ lotId: l.id, qty: fromMilli(take), unitCost: l.unit_cost, batchNo: l.batch_no, expiresOn: l.expires_on, locationId: l.location_id });
      if (!c.skipMovement) await this.movement(q, { companyId: c.companyId, itemId: c.itemId, lotId: l.id, kind: c.kind, from: { warehouseId: c.from.warehouseId, locationId: l.location_id }, to: c.to, qtyMilli: take, unitCost: l.unit_cost, reason: c.reason, userId: c.userId, refType: c.refType, refId: c.refId });
    }
    return out;
  }
}
