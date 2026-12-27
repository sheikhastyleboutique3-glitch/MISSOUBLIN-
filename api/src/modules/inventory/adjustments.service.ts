import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { fromMilli, toMilli } from '../../common/qty';
import { ApprovalsService, ApprovalRequest } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { StockEngine } from './stock.engine';

export const ADJUSTMENT = 'inventory_adjustment';
export const COUNT = 'inventory_count';
type AdjKind = 'damage' | 'missing' | 'correction';
interface AdjPayload { warehouseId: string; itemId: string; lotId?: string; kind: AdjKind; qtyDelta: number; unitCost?: string }

/** Stock never changes by an adjustment directly: it is requested, approved by someone else (second level above the money limit), then applied. */
@Injectable()
export class AdjustmentsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly approvals: ApprovalsService, private readonly engine: StockEngine) {}

  onModuleInit() {
    this.approvals.register(ADJUSTMENT, (q, req) => this.applyAdjustment(q, req));
    this.approvals.register(COUNT, (q, req) => this.applyCount(q, req), async (q, req) => {
      await q.query(`update stock_counts set status='rejected', closed_at=now() where id=$1`, [(req.payload as any).countId]);
    });
  }

  private async access(u: AuthUser, warehouseId: string) {
    const w = await this.engine.warehouse(this.db, u.companyId, warehouseId);
    await this.authz.assert(u.id, 'inventory.adjust.request', { branchId: w.branch_id });
    return w;
  }

  // ---- single adjustments ----
  async request(u: AuthUser, d: { warehouseId: string; itemId: string; lotId?: string; kind: AdjKind; qtyDelta: number; unitCost?: number; reason: string }) {
    await this.access(u, d.warehouseId);
    const delta = toMilli(d.qtyDelta);
    if (delta === 0) throw new BadRequestException({ code: 'invalid_quantity' });
    if (d.kind !== 'correction' && delta > 0) throw new BadRequestException({ code: 'damage_must_reduce' });
    return this.db.tx(async q => {
      await this.engine.item(q, u.companyId, d.itemId);
      let cost: string;
      if (d.lotId) {
        const lot = (await q.query('select unit_cost, qty from stock_lots where id=$1 and warehouse_id=$2 and item_id=$3', [d.lotId, d.warehouseId, d.itemId])).rows[0];
        if (!lot) throw new NotFoundException({ code: 'lot_not_found' });
        if (delta < 0 && toMilli(lot.qty) < -delta) throw new ConflictException({ code: 'insufficient_stock', available: lot.qty });
        cost = lot.unit_cost;
      } else {
        if (delta < 0) throw new BadRequestException({ code: 'lot_required' }); // say exactly which stock is damaged or missing
        if (d.unitCost === undefined) throw new BadRequestException({ code: 'unit_cost_required' });
        cost = d.unitCost.toFixed(4);
      }
      const payload: AdjPayload = { warehouseId: d.warehouseId, itemId: d.itemId, lotId: d.lotId, kind: d.kind, qtyDelta: d.qtyDelta, unitCost: cost };
      const amount = Math.round(Math.abs(delta) * Number(cost)) / 1000;
      const wb = (await q.query('select branch_id from warehouses where id=$1', [d.warehouseId])).rows[0]?.branch_id ?? null;   // central warehouse: company-wide approver
      return this.approvals.request(q, u, ADJUSTMENT, payload, { amount, reason: d.reason, branchId: wb });
    });
  }

  private async applyAdjustment(q: Queryable, req: ApprovalRequest) {
    const p = req.payload as AdjPayload; const delta = toMilli(p.qtyDelta);
    const reason = `${p.kind}: ${req.reason ?? ''}`.trim();
    const common = { companyId: req.company_id, userId: req.requested_by, kind: p.kind as any, reason: reason.length >= 3 ? reason : p.kind, refType: 'approval', refId: req.id };
    if (delta < 0) {
      await this.engine.consume(q, { ...common, from: { warehouseId: p.warehouseId }, itemId: p.itemId, qtyMilli: -delta, lotId: p.lotId, allowExpired: true });
    } else if (p.lotId) {
      const lot = (await q.query('select unit_cost, location_id from stock_lots where id=$1 for update', [p.lotId])).rows[0];
      if (!lot) throw new Error('lot no longer exists');
      await q.query('update stock_lots set qty = qty + $2 where id=$1', [p.lotId, fromMilli(delta)]);
      await this.engine.movement(q, { ...common, itemId: p.itemId, lotId: p.lotId, to: { warehouseId: p.warehouseId, locationId: lot.location_id }, qtyMilli: delta, unitCost: lot.unit_cost });
    } else {
      const lotId = await this.engine.addToLot(q, { warehouseId: p.warehouseId, itemId: p.itemId, unitCost: p.unitCost!, qtyMilli: delta });
      await this.engine.movement(q, { ...common, itemId: p.itemId, lotId, to: { warehouseId: p.warehouseId }, qtyMilli: delta, unitCost: p.unitCost! });
    }
  }

  // ---- stock counts ----
  async startCount(u: AuthUser, warehouseId: string) {
    await this.access(u, warehouseId);
    return this.db.tx(async q => {
      let c;
      try { c = (await q.query('insert into stock_counts(company_id,warehouse_id,created_by) values ($1,$2,$3) returning *', [u.companyId, warehouseId, u.id])).rows[0]; }
      catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'count_already_open' }); throw e; }
      await q.query(`insert into stock_count_lines(count_id,lot_id,item_id,expected_qty) select $1, id, item_id, qty from stock_lots where warehouse_id=$2 and qty > 0`, [c.id, warehouseId]);
      return c;
    });
  }

  private async loadCount(q: Queryable, u: AuthUser, id: string, lock = false) {
    const c = (await q.query(`select * from stock_counts where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!c) throw new NotFoundException({ code: 'count_not_found' });
    const w = await this.engine.warehouse(q, u.companyId, c.warehouse_id);
    await this.authz.assert(u.id, 'inventory.adjust.request', { branchId: w.branch_id }, q);
    return c;
  }

  async getCount(u: AuthUser, id: string) {
    const c = await this.loadCount(this.db, u, id);
    const lines = (await this.db.query(
      `select l.lot_id, i.sku, i.name, l.expected_qty::text, l.counted_qty::text, (l.counted_qty - l.expected_qty)::text as variance
         from stock_count_lines l join inventory_items i on i.id=l.item_id where l.count_id=$1 order by i.name`, [id])).rows;
    return { ...c, lines };
  }

  async setLines(u: AuthUser, id: string, lines: { lotId: string; countedQty: number }[]) {
    return this.db.tx(async q => {
      const c = await this.loadCount(q, u, id, true);
      if (c.status !== 'open') throw new ConflictException({ code: 'count_not_open' });
      for (const l of lines) {
        const r = await q.query('update stock_count_lines set counted_qty=$3 where count_id=$1 and lot_id=$2', [id, l.lotId, fromMilli(toMilli(l.countedQty))]);
        if (!r.rowCount) throw new NotFoundException({ code: 'lot_not_found' });
      }
      return { updated: lines.length };
    });
  }

  /** Every line must be counted. No variance closes the count; otherwise the variances go to approval as one request. */
  async submit(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const c = await this.loadCount(q, u, id, true);
      if (c.status !== 'open') throw new ConflictException({ code: 'count_not_open' });
      const lines = (await q.query(
        `select l.counted_qty, l.expected_qty, coalesce(s.unit_cost,0) as unit_cost from stock_count_lines l join stock_lots s on s.id=l.lot_id where l.count_id=$1`, [id])).rows;
      if (lines.some((l: any) => l.counted_qty === null)) throw new ConflictException({ code: 'count_incomplete' });
      const variances = lines.filter((l: any) => toMilli(l.counted_qty) !== toMilli(l.expected_qty));
      if (!variances.length) {
        await q.query(`update stock_counts set status='reconciled', closed_at=now() where id=$1`, [id]);
        await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'count.reconciled', entityType: 'stock_count', entityId: id, after: { variances: 0 } });
        return { status: 'reconciled', variances: 0 };
      }
      const amount = variances.reduce((s: number, l: any) => s + Math.abs(toMilli(l.counted_qty) - toMilli(l.expected_qty)) * Number(l.unit_cost), 0) / 1000;
      const req = await this.approvals.request(q, u, COUNT, { countId: id }, { amount: Math.round(amount * 100) / 100, reason: `Stock count ${id}`, branchId: (await q.query('select branch_id from warehouses where id=$1', [c.warehouse_id])).rows[0]?.branch_id ?? null });
      await q.query(`update stock_counts set status='submitted', approval_id=$2 where id=$1`, [id, req.id]);
      return { status: 'submitted', variances: variances.length, approvalId: req.id };
    });
  }

  private async applyCount(q: Queryable, req: ApprovalRequest) {
    const countId = (req.payload as any).countId;
    const lines = (await q.query(`select l.*, s.warehouse_id, s.unit_cost, s.location_id from stock_count_lines l join stock_lots s on s.id=l.lot_id where l.count_id=$1`, [countId])).rows;
    for (const l of lines) {
      const delta = toMilli(l.counted_qty) - toMilli(l.expected_qty);
      if (delta === 0) continue;
      const common = { companyId: req.company_id, userId: req.requested_by, kind: 'count_adjust' as const, reason: `Stock count variance (${countId})`, refType: 'approval', refId: req.id };
      if (delta < 0) await this.engine.consume(q, { ...common, from: { warehouseId: l.warehouse_id }, itemId: l.item_id, qtyMilli: -delta, lotId: l.lot_id, allowExpired: true });
      else {
        await q.query('update stock_lots set qty = qty + $2 where id=$1', [l.lot_id, fromMilli(delta)]);
        await this.engine.movement(q, { ...common, itemId: l.item_id, lotId: l.lot_id, to: { warehouseId: l.warehouse_id, locationId: l.location_id }, qtyMilli: delta, unitCost: l.unit_cost });
      }
    }
    await q.query(`update stock_counts set status='reconciled', closed_at=now() where id=$1`, [countId]);
  }

  /** Releases a count that is stuck: still open, or submitted but its approval failed. */
  async cancel(u: AuthUser, id: string, reason: string) {
    if (!reason || reason.trim().length < 3) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const c = await this.loadCount(q, u, id, true);
      const failed = c.status === 'submitted' && c.approval_id && (await q.query(`select 1 from approval_requests where id=$1 and status='failed'`, [c.approval_id], )).rowCount;
      if (c.status !== 'open' && !failed) throw new ConflictException({ code: 'count_not_cancellable' });
      await q.query(`update stock_counts set status='rejected', closed_at=now() where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'count.cancelled', entityType: 'stock_count', entityId: id, reason });
      return { status: 'rejected' };
    });
  }
}
