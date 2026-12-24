import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { toMilli } from '../../common/qty';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { StockEngine } from './stock.engine';

const dup = (e: any) => e.code === '23505' || String(e.message).includes('unique') || String(e.message).includes('duplicate');
const money = (n: number) => n.toFixed(4);

@Injectable()
export class InventoryService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly engine: StockEngine) {}

  /** Warehouse access follows the branch: branch-scoped roles reach their own branch's warehouses, central warehouses need company scope. */
  private async access(u: AuthUser, permission: string, warehouseId: string) {
    const w = await this.engine.warehouse(this.db, u.companyId, warehouseId);
    await this.authz.assert(u.id, permission, { branchId: w.branch_id });
    return w;
  }

  // ---- master data ----
  async createWarehouse(u: AuthUser, d: { code: string; name: string; branchId?: string }) {
    await this.authz.assert(u.id, 'inventory.manage');
    if (d.branchId && !(await this.db.query('select 1 from branches where id=$1 and company_id=$2', [d.branchId, u.companyId])).rowCount) throw new BadRequestException({ code: 'unknown_branch' });
    return this.db.tx(async q => {
      let w; try { w = (await q.query('insert into warehouses(company_id,branch_id,code,name) values ($1,$2,$3,$4) returning *', [u.companyId, d.branchId ?? null, d.code, d.name])).rows[0]; }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_warehouse' }); throw e; }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'warehouse.create', entityType: 'warehouse', entityId: w.id, after: w });
      return w;
    });
  }
  async addLocation(u: AuthUser, warehouseId: string, code: string) {
    await this.authz.assert(u.id, 'inventory.manage'); await this.engine.warehouse(this.db, u.companyId, warehouseId);
    try { return (await this.db.query('insert into storage_locations(warehouse_id,code) values ($1,$2) returning *', [warehouseId, code])).rows[0]; }
    catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_location' }); throw e; }
  }
  async listWarehouses(u: AuthUser) {
    const s = await this.authz.assertAny(u.id, 'inventory.read');
    return (await this.db.query(`select * from warehouses where company_id=$1 and ($2::boolean or branch_id = any($3::uuid[])) order by code`, [u.companyId, s.company, s.branchIds])).rows;
  }
  async createItem(u: AuthUser, d: { sku: string; name: string; barcode?: string; unit?: string; trackBatches?: boolean; trackExpiry?: boolean }) {
    await this.authz.assert(u.id, 'inventory.manage');
    return this.db.tx(async q => {
      let i; try { i = (await q.query('insert into inventory_items(company_id,sku,barcode,name,unit,track_batches,track_expiry) values ($1,$2,$3,$4,$5,$6,$7) returning *',
        [u.companyId, d.sku.trim().toUpperCase(), d.barcode ?? null, d.name, d.unit ?? 'unit', !!d.trackBatches || !!d.trackExpiry, !!d.trackExpiry])).rows[0]; }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_item' }); throw e; }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'item.create', entityType: 'item', entityId: i.id, after: i });
      return i;
    });
  }
  async listItems(u: AuthUser, search?: string) {
    await this.authz.assertAny(u.id, 'inventory.read');
    const like = search ? `%${search.replace(/[\\%_]/g, m => '\\' + m)}%` : null;
    return (await this.db.query(`select * from inventory_items where company_id=$1 and active and ($2::text is null or name ilike $2 escape '\\' or sku ilike $2 escape '\\') order by name limit 100`, [u.companyId, like])).rows;
  }
  async byBarcode(u: AuthUser, code: string) {
    await this.authz.assertAny(u.id, 'inventory.read');
    const i = (await this.db.query('select * from inventory_items where company_id=$1 and barcode=$2 and active', [u.companyId, code])).rows[0];
    if (!i) throw new NotFoundException({ code: 'item_not_found' });
    return i;
  }
  async setLevels(u: AuthUser, warehouseId: string, itemId: string, min: number, max?: number) {
    await this.authz.assert(u.id, 'inventory.manage'); await this.engine.warehouse(this.db, u.companyId, warehouseId); await this.engine.item(this.db, u.companyId, itemId);
    if (max !== undefined && max < min) throw new BadRequestException({ code: 'invalid_levels' });
    await this.db.query(`insert into item_levels(warehouse_id,item_id,min_qty,max_qty) values ($1,$2,$3,$4) on conflict (warehouse_id,item_id) do update set min_qty=excluded.min_qty, max_qty=excluded.max_qty`, [warehouseId, itemId, min, max ?? null]);
    return { warehouseId, itemId, min, max: max ?? null };
  }

  // ---- movements ----
  async receive(u: AuthUser, d: { warehouseId: string; locationId?: string; itemId: string; qty: number; unitCost: number; batchNo?: string; expiresOn?: string; kind?: 'receipt' | 'return'; reason: string; refType?: string; refId?: string }) {
    await this.access(u, 'inventory.move', d.warehouseId);
    return this.db.tx(async q => {
      const lotId = await this.engine.receive(q, { companyId: u.companyId, userId: u.id, to: { warehouseId: d.warehouseId, locationId: d.locationId }, itemId: d.itemId, qtyMilli: toMilli(d.qty), unitCost: money(d.unitCost), batchNo: d.batchNo, expiresOn: d.expiresOn, kind: d.kind ?? 'receipt', reason: d.reason, refType: d.refType, refId: d.refId });
      return { lotId };
    });
  }

  async issue(u: AuthUser, d: { warehouseId: string; itemId: string; qty: number; lotId?: string; reason: string }) {
    await this.access(u, 'inventory.move', d.warehouseId);
    return this.db.tx(async q => ({ consumed: await this.engine.consume(q, { companyId: u.companyId, userId: u.id, from: { warehouseId: d.warehouseId }, itemId: d.itemId, qtyMilli: toMilli(d.qty), lotId: d.lotId, kind: 'issue', reason: d.reason }) }));
  }

  /** Atomic transfer: out of the source and into the destination in one transaction, batch, expiry and cost preserved. */
  async transfer(u: AuthUser, d: { fromWarehouseId: string; toWarehouseId: string; toLocationId?: string; itemId: string; qty: number; reason: string }) {
    if (d.fromWarehouseId === d.toWarehouseId) throw new BadRequestException({ code: 'same_warehouse' });
    await this.access(u, 'inventory.move', d.fromWarehouseId); await this.access(u, 'inventory.move', d.toWarehouseId);
    return this.db.tx(async q => {
      const out = await this.engine.consume(q, { companyId: u.companyId, userId: u.id, from: { warehouseId: d.fromWarehouseId }, to: { warehouseId: d.toWarehouseId, locationId: d.toLocationId }, itemId: d.itemId, qtyMilli: toMilli(d.qty), kind: 'transfer_out', reason: d.reason });
      for (const c of out) {
        const lotId = await this.engine.addToLot(q, { warehouseId: d.toWarehouseId, locationId: d.toLocationId, itemId: d.itemId, batchNo: c.batchNo, expiresOn: c.expiresOn, unitCost: c.unitCost, qtyMilli: toMilli(c.qty) });
        await this.engine.movement(q, { companyId: u.companyId, itemId: d.itemId, lotId, kind: 'transfer_in', from: { warehouseId: d.fromWarehouseId }, to: { warehouseId: d.toWarehouseId, locationId: d.toLocationId }, qtyMilli: toMilli(c.qty), unitCost: c.unitCost, reason: d.reason, userId: u.id });
      }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'stock.transfer', entityType: 'item', entityId: d.itemId, after: { from: d.fromWarehouseId, to: d.toWarehouseId, qty: d.qty }, reason: d.reason });
      return { moved: out };
    });
  }

  // ---- reads ----
  async stock(u: AuthUser, warehouseId: string) {
    await this.access(u, 'inventory.read', warehouseId);
    return (await this.db.query(
      `select i.id as item_id, i.sku, i.name, i.unit, sum(l.qty)::text as qty, round(sum(l.qty * l.unit_cost), 2)::text as value,
              json_agg(json_build_object('lot_id', l.id, 'batch_no', l.batch_no, 'expires_on', l.expires_on, 'qty', l.qty::text, 'unit_cost', l.unit_cost::text) order by l.expires_on nulls last) as lots
         from stock_lots l join inventory_items i on i.id=l.item_id where l.warehouse_id=$1 and l.qty > 0 group by i.id order by i.name`, [warehouseId])).rows;
  }

  async movements(u: AuthUser, f: { warehouseId?: string; itemId?: string; limit?: number }) {
    if (f.warehouseId) await this.access(u, 'inventory.read', f.warehouseId); else await this.authz.assert(u.id, 'inventory.read');
    return (await this.db.query(
      `select id, item_id, lot_id, kind, from_warehouse_id, to_warehouse_id, qty::text, unit_cost::text, reason, user_id, created_at from stock_movements
        where company_id=$1 and ($2::uuid is null or item_id=$2) and ($3::uuid is null or from_warehouse_id=$3 or to_warehouse_id=$3) order by id desc limit $4`,
      [u.companyId, f.itemId ?? null, f.warehouseId ?? null, Math.min(f.limit ?? 100, 500)])).rows;
  }

  private async scoped(u: AuthUser) {
    const s = await this.authz.assertAny(u.id, 'inventory.read');
    return { company: s.company, branches: s.branchIds };
  }

  async lowStock(u: AuthUser) {
    const sc = await this.scoped(u);
    return (await this.db.query(
      `select w.id as warehouse_id, w.code, i.id as item_id, i.sku, i.name, lv.min_qty::text, lv.max_qty::text, coalesce(sum(l.qty),0)::text as qty,
              case when coalesce(sum(l.qty),0) < lv.min_qty then 'below_min' else 'above_max' end as problem
         from item_levels lv join warehouses w on w.id=lv.warehouse_id join inventory_items i on i.id=lv.item_id
         left join stock_lots l on l.warehouse_id=lv.warehouse_id and l.item_id=lv.item_id
        where w.company_id=$1 and ($2::boolean or w.branch_id = any($3::uuid[]))
        group by w.id, i.id, lv.min_qty, lv.max_qty
       having coalesce(sum(l.qty),0) < lv.min_qty or (lv.max_qty is not null and coalesce(sum(l.qty),0) > lv.max_qty) order by w.code, i.name`, [u.companyId, sc.company, sc.branches])).rows;
  }

  async expiring(u: AuthUser, days: number) {
    const sc = await this.scoped(u);
    return (await this.db.query(
      `select w.code as warehouse, i.sku, i.name, l.id as lot_id, l.batch_no, l.expires_on, l.qty::text, (l.expires_on < current_date) as expired
         from stock_lots l join warehouses w on w.id=l.warehouse_id join inventory_items i on i.id=l.item_id
        where w.company_id=$1 and l.qty > 0 and l.expires_on is not null and l.expires_on <= current_date + $4::int and ($2::boolean or w.branch_id = any($3::uuid[])) order by l.expires_on`,
      [u.companyId, sc.company, sc.branches, days])).rows;
  }

  async valuation(u: AuthUser) {
    const sc = await this.scoped(u);
    const rows = (await this.db.query(
      `select w.id as warehouse_id, w.code, round(coalesce(sum(l.qty * l.unit_cost),0), 2)::text as value from warehouses w left join stock_lots l on l.warehouse_id=w.id and l.qty > 0
        where w.company_id=$1 and ($2::boolean or w.branch_id = any($3::uuid[])) group by w.id order by w.code`, [u.companyId, sc.company, sc.branches])).rows;
    return { method: 'actual cost per lot (each lot valued at its own receipt cost)', warehouses: rows, total: rows.reduce((s: number, r: any) => s + Number(r.value), 0).toFixed(2) };
  }
}
