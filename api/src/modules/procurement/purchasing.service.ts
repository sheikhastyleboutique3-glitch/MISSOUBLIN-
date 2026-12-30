import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';

export const PURCHASE_REQUEST = 'purchase_request';
export interface PrLineIn { itemId?: string; expenseAccountId?: string; description: string; qty: number; estUnitPrice: number }
export interface PoLineIn { prLineId: string; qty: number; unitPrice: number }

/** Purchase requests (what a department needs) and purchase orders (what we commit to buy, from whom, at what price). */
@Injectable()
export class PurchasingService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService, private readonly settings: SettingsService) {}

  onModuleInit() {
    this.approvals.register(PURCHASE_REQUEST,
      async (q, req) => { const r = await q.query(`update purchase_requests set status='approved' where id=$1 and status='pending_approval' returning id`, [(req.payload as any).prId]); if (!r.rowCount) throw new Error('purchase request is no longer pending'); },
      async (q, req) => { await q.query(`update purchase_requests set status='rejected' where id=$1 and status='pending_approval'`, [(req.payload as any).prId]); });
  }

  // ---------------- purchase requests ----------------
  async createPr(u: AuthUser, d: { departmentId?: string; branchId?: string; justification: string; neededBy?: string; lines: PrLineIn[] }) {
    await this.authz.assertAny(u.id, 'procurement.pr.create');
    if (!d.lines?.length) throw new BadRequestException({ code: 'lines_required' });
    return this.db.tx(async q => {
      let total = 0;
      for (const l of d.lines) {
        if ((l.itemId ? 1 : 0) + (l.expenseAccountId ? 1 : 0) !== 1) throw new BadRequestException({ code: 'line_destination_invalid' }); // stock item OR expense account
        if (l.itemId && !(await q.query('select 1 from inventory_items where id=$1 and company_id=$2 and active', [l.itemId, u.companyId])).rowCount) throw new NotFoundException({ code: 'item_not_found' });
        if (l.expenseAccountId && !(await q.query(`select 1 from accounts where id=$1 and company_id=$2 and allow_posting and active and type='expense'`, [l.expenseAccountId, u.companyId])).rowCount) throw new BadRequestException({ code: 'account_not_postable' });
        total += Math.round(l.qty * toCents(l.estUnitPrice));
      }
      const no = `PR-${String((await q.query(`select nextval('pr_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
      const pr = (await q.query(`insert into purchase_requests(company_id,pr_no,requester_id,department_id,branch_id,justification,needed_by,total) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [u.companyId, no, u.id, d.departmentId ?? null, d.branchId ?? null, d.justification, d.neededBy ?? null, fromCents(total)])).rows[0];
      for (const l of d.lines) await q.query('insert into purchase_request_lines(pr_id,item_id,expense_account_id,description,qty,est_unit_price) values ($1,$2,$3,$4,$5,$6)', [pr.id, l.itemId ?? null, l.expenseAccountId ?? null, l.description, l.qty, l.estUnitPrice]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'purchase_request.created', entityType: 'purchase_request', entityId: pr.id, after: { prNo: no, total: fromCents(total) } });
      return { id: pr.id, prNo: no, total: fromCents(total) };
    });
  }

  private async pr(q: Queryable, u: AuthUser, id: string, lock = false) {
    const p = (await q.query(`select * from purchase_requests where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!p) throw new NotFoundException({ code: 'pr_not_found' });
    return p;
  }

  async submitPr(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'procurement.pr.create');
    return this.db.tx(async q => {
      const p = await this.pr(q, u, id, true);
      if (p.requester_id !== u.id) throw new ForbiddenException({ code: 'not_your_request' });
      if (p.status !== 'draft') throw new ConflictException({ code: 'pr_not_draft' });
      const req = await this.approvals.request(q, u, PURCHASE_REQUEST, { prId: id }, { amount: Number(p.total), reason: `${p.pr_no}: ${p.justification}`.slice(0, 300) });
      await q.query(`update purchase_requests set status='pending_approval', approval_id=$2 where id=$1`, [id, req.id]);
      return { id, status: 'pending_approval', approvalId: req.id };
    });
  }

  async cancelPr(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'procurement.pr.create');
    return this.db.tx(async q => {
      const p = await this.pr(q, u, id, true);
      if (p.requester_id !== u.id) throw new ForbiddenException({ code: 'not_your_request' });
      if (p.status !== 'draft') throw new ConflictException({ code: 'pr_not_draft' });
      await q.query(`update purchase_requests set status='cancelled' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'purchase_request.cancelled', entityType: 'purchase_request', entityId: id });
      return { id, status: 'cancelled' };
    });
  }

  async listPr(u: AuthUser, status?: string) {
    const s = await this.authz.assertAny(u.id, 'procurement.read');
    return (await this.db.query(`select id, pr_no, requester_id, status, total::text, needed_by, created_at from purchase_requests where company_id=$1 and ($2::text is null or status=$2) and ($3::boolean or requester_id=$4) order by created_at desc ${pageSql(300)}`,
      [u.companyId, status ?? null, s.company, u.id])).rows;
  }

  async getPr(u: AuthUser, id: string) {
    const s = await this.authz.assertAny(u.id, 'procurement.read');
    const p = await this.pr(this.db, u, id);
    if (!s.company && p.requester_id !== u.id) throw new NotFoundException({ code: 'pr_not_found' });
    p.lines = (await this.db.query('select id, item_id, expense_account_id, description, qty::text, est_unit_price::text from purchase_request_lines where pr_id=$1', [id])).rows;
    return p;
  }

  // ---------------- purchase orders ----------------
  async createPo(u: AuthUser, d: { prId: string; supplierId: string; expectedDate?: string; notes?: string; lines: PoLineIn[] }) {
    await this.authz.assert(u.id, 'procurement.po.manage');
    if (!d.lines?.length) throw new BadRequestException({ code: 'lines_required' });
    if (new Set(d.lines.map(l => l.prLineId)).size !== d.lines.length) throw new BadRequestException({ code: 'duplicate_lines' });
    return this.db.tx(async q => {
      const p = await this.pr(q, u, d.prId, true);
      if (p.status !== 'approved') throw new ConflictException({ code: p.status === 'ordered' ? 'pr_already_ordered' : 'pr_not_approved' });
      if (p.requester_id === u.id) throw new ForbiddenException({ code: 'separation_of_duties' }); // the person who asked for it cannot also buy it
      const sup = (await q.query('select status from suppliers where id=$1 and company_id=$2', [d.supplierId, u.companyId])).rows[0];
      if (!sup) throw new NotFoundException({ code: 'supplier_not_found' });
      if (sup.status !== 'approved') throw new ConflictException({ code: 'supplier_not_approved' });
      const prLines = (await q.query('select * from purchase_request_lines where pr_id=$1', [d.prId])).rows;
      let total = 0;
      for (const l of d.lines) {
        const pl = prLines.find((x: any) => x.id === l.prLineId);
        if (!pl) throw new BadRequestException({ code: 'pr_line_not_found' });
        if (l.qty > Number(pl.qty)) throw new BadRequestException({ code: 'qty_exceeds_request' });
        total += Math.round(l.qty * toCents(l.unitPrice));
      }
      const tol = await this.settings.getValue<number>(q, u.companyId, 'procurement.po_tolerance_pct');
      if (total > Math.floor(toCents(p.total) * (1 + tol / 100))) throw new ConflictException({ code: 'po_exceeds_request', requested: p.total, ordered: fromCents(total) });
      const no = `PO-${String((await q.query(`select nextval('po_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
      const po = (await q.query(`insert into purchase_orders(company_id,po_no,pr_id,supplier_id,expected_date,total,notes,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [u.companyId, no, d.prId, d.supplierId, d.expectedDate ?? null, fromCents(total), d.notes ?? null, u.id])).rows[0];
      for (const l of d.lines) {
        const pl = prLines.find((x: any) => x.id === l.prLineId);
        await q.query('insert into purchase_order_lines(po_id,pr_line_id,item_id,expense_account_id,description,qty,unit_price) values ($1,$2,$3,$4,$5,$6,$7)', [po.id, pl.id, pl.item_id, pl.expense_account_id, pl.description, l.qty, l.unitPrice]);
      }
      await q.query(`update purchase_requests set status='ordered' where id=$1`, [d.prId]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'purchase_order.created', entityType: 'purchase_order', entityId: po.id, after: { poNo: no, total: fromCents(total), supplierId: d.supplierId } });
      return { id: po.id, poNo: no, total: fromCents(total) };
    });
  }

  private async po(q: Queryable, u: AuthUser, id: string, lock = false) {
    const p = (await q.query(`select * from purchase_orders where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!p) throw new NotFoundException({ code: 'po_not_found' });
    return p;
  }

  async issuePo(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'procurement.po.manage');
    return this.db.tx(async q => {
      const p = await this.po(q, u, id, true);
      if (p.status !== 'draft') throw new ConflictException({ code: 'po_not_draft' });
      if ((await q.query(`select status from suppliers where id=$1`, [p.supplier_id])).rows[0].status !== 'approved') throw new ConflictException({ code: 'supplier_not_approved' });
      await q.query(`update purchase_orders set status='issued', issued_by=$2, issued_at=now() where id=$1`, [id, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'purchase_order.issued', entityType: 'purchase_order', entityId: id, after: { poNo: p.po_no, total: p.total } });
      return { id, status: 'issued' };
    });
  }

  /** Only an order with nothing received can be cancelled; the request returns to "approved" so it can be ordered again. */
  async cancelPo(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'procurement.po.manage');
    return this.db.tx(async q => {
      const p = await this.po(q, u, id, true);
      if (!['draft', 'issued'].includes(p.status)) throw new ConflictException({ code: 'po_locked' });
      if ((await q.query('select 1 from goods_receipts where po_id=$1', [id])).rowCount) throw new ConflictException({ code: 'po_locked' });
      await q.query(`update purchase_orders set status='cancelled' where id=$1`, [id]);
      await q.query(`update purchase_requests set status='approved' where id=$1 and status='ordered'`, [p.pr_id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'purchase_order.cancelled', entityType: 'purchase_order', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }

  async listPo(u: AuthUser, status?: string) {
    await this.authz.assert(u.id, 'procurement.read');
    return (await this.db.query(`select id, po_no, pr_id, supplier_id, status, total::text, expected_date, created_at from purchase_orders where company_id=$1 and ($2::text is null or status=$2) order by created_at desc ${pageSql(300)}`, [u.companyId, status ?? null])).rows;
  }
  async getPo(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'procurement.read');
    const p = await this.po(this.db, u, id);
    p.lines = (await this.db.query('select id, item_id, expense_account_id, description, qty::text, unit_price::text, received_qty::text, rejected_qty::text, invoiced_qty::text from purchase_order_lines where po_id=$1', [id])).rows;
    return p;
  }
}
