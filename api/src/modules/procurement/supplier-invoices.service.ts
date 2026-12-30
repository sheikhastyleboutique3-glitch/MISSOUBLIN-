import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { fromMilli, toMilli } from '../../common/qty';
import { localDate } from '../../common/zoned';
import { approvalParticipants, ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { JournalService, LineIn } from '../accounting/journal.service';
import { TreasuryService } from '../accounting/treasury.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';
import { lineCents, normalizeInvoiceNo } from './util';

export const SUPPLIER_INVOICE = 'supplier_invoice', INVOICE_EXCEPTION = 'invoice_exception';
export interface InvoiceLineIn { poLineId: string; qty: number; unitPrice: number }
type Reason = { code: 'quantity_exceeds_received' | 'price_variance'; poLineId: string; detail: string };

/**
 * Supplier invoices against a purchase order, with a three-way match (order, receipt, invoice).
 * - Quantity above what was received and not yet invoiced: held, and NOT overridable (we do not pay for goods we have not received).
 * - Price above the order price beyond tolerance: held, and an approver with the override permission may accept it.
 * Quantity is reserved (invoiced_qty) only while an invoice can still be paid, so one delivery can never be invoiced twice.
 */
@Injectable()
export class SupplierInvoicesService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService,
    private readonly journal: JournalService, private readonly treasury: TreasuryService, private readonly settings: SettingsService) {}

  onModuleInit() {
    this.approvals.register(SUPPLIER_INVOICE,
      async (q, req) => {
        const inv = (await q.query(`select * from supplier_invoices where id=$1 and status='pending_approval' for update`, [(req.payload as any).invoiceId])).rows[0];
        if (!inv) throw new Error('invoice is no longer pending');
        const entryId = await this.post(q, inv);
        await q.query(`update supplier_invoices set status='approved', entry_id=$2 where id=$1`, [inv.id, entryId]);
      },
      async (q, req) => { await this.release(q, (req.payload as any).invoiceId, 'rejected', 'pending_approval'); },
      async (q, req, actorId) => { // whoever recorded the invoice cannot approve it
        const inv = (await q.query('select recorded_by from supplier_invoices where id=$1', [(req.payload as any).invoiceId])).rows[0];
        if (inv?.recorded_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
    this.approvals.register(INVOICE_EXCEPTION,
      async (q, req) => {
        const inv = (await q.query(`select * from supplier_invoices where id=$1 and status='on_hold' for update`, [(req.payload as any).invoiceId])).rows[0];
        if (!inv) throw new Error('invoice is no longer on hold');
        const lines = (await q.query('select * from supplier_invoice_lines where invoice_id=$1', [inv.id])).rows;
        const reasons = await this.evaluate(q, inv.company_id, inv.po_id, lines.map((l: any) => ({ poLineId: l.po_line_id, qty: Number(l.qty), unitPrice: Number(l.unit_price) })));
        if (reasons.some(r => r.code === 'quantity_exceeds_received')) throw new Error('quantity still exceeds what was received'); // price can be overridden, quantity cannot
        await this.reserve(q, lines);
        await q.query(`update supplier_invoices set status='matched' where id=$1`, [inv.id]);
      },
      async (q, req) => { await q.query(`update supplier_invoices set status='rejected' where id=$1 and status='on_hold'`, [(req.payload as any).invoiceId]); },
      async (q, req, actorId) => {
        const inv = (await q.query('select recorded_by from supplier_invoices where id=$1', [(req.payload as any).invoiceId])).rows[0];
        if (inv?.recorded_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
  }

  // ---- matching ----
  private async evaluate(q: Queryable, companyId: string, poId: string, lines: InvoiceLineIn[]): Promise<Reason[]> {
    const tol = await this.settings.getValue<number>(q, companyId, 'procurement.price_tolerance_pct');
    const reasons: Reason[] = [];
    for (const l of lines) {
      const pl = (await q.query('select * from purchase_order_lines where id=$1 and po_id=$2 for update', [l.poLineId, poId])).rows[0];
      if (!pl) throw new BadRequestException({ code: 'po_line_not_found' });
      const free = toMilli(pl.received_qty) - toMilli(pl.invoiced_qty);
      if (toMilli(l.qty) > free) reasons.push({ code: 'quantity_exceeds_received', poLineId: pl.id, detail: `invoiced ${l.qty}, received and not yet invoiced ${fromMilli(free)}` });
      const po = toCents(pl.unit_price), inv = toCents(l.unitPrice);
      if (inv > Math.floor(po * (1 + tol / 100))) reasons.push({ code: 'price_variance', poLineId: pl.id, detail: `invoice price ${l.unitPrice}, order price ${pl.unit_price}` }); // paying less than ordered is never held
    }
    return reasons;
  }
  private async reserve(q: Queryable, lines: { po_line_id: string; qty: string }[]) {
    for (const l of lines) {
      const r = await q.query('update purchase_order_lines set invoiced_qty = invoiced_qty + $2 where id=$1 and invoiced_qty + $2 <= received_qty', [l.po_line_id, l.qty]);
      if (!r.rowCount) throw new ConflictException({ code: 'quantity_exceeds_received' });
    }
  }
  /** Gives the reserved quantity back and sets the new status. */
  private async release(q: Queryable, invoiceId: string, to: 'rejected' | 'void', from: string) {
    const r = await q.query(`update supplier_invoices set status=$2 where id=$1 and status=$3 returning id`, [invoiceId, to, from]);
    if (!r.rowCount) return;
    await q.query(`update purchase_order_lines p set invoiced_qty = p.invoiced_qty - l.qty from supplier_invoice_lines l where l.invoice_id=$1 and l.po_line_id=p.id`, [invoiceId]);
  }

  async record(u: AuthUser, d: { poId: string; invoiceNo: string; invoiceDate: string; dueDate?: string; tax?: number; lines: InvoiceLineIn[]; confirmNotDuplicate?: boolean }) {
    await this.authz.assert(u.id, 'procurement.invoice.record');
    if (!d.lines?.length) throw new BadRequestException({ code: 'lines_required' });
    if (new Set(d.lines.map(l => l.poLineId)).size !== d.lines.length) throw new BadRequestException({ code: 'duplicate_lines' });
    return this.db.tx(async q => {
      const po = (await q.query('select * from purchase_orders where id=$1 and company_id=$2 for update', [d.poId, u.companyId])).rows[0];
      if (!po) throw new NotFoundException({ code: 'po_not_found' });
      if (!['partially_received', 'received'].includes(po.status)) throw new ConflictException({ code: 'po_nothing_received' });
      if ((await q.query(`select status from suppliers where id=$1`, [po.supplier_id])).rows[0].status !== 'approved') throw new ConflictException({ code: 'supplier_not_approved' });
      const norm = normalizeInvoiceNo(d.invoiceNo);
      if (!norm) throw new BadRequestException({ code: 'invoice_no_invalid' });
      if ((await q.query(`select 1 from supplier_invoices where supplier_id=$1 and invoice_no_norm=$2 and status<>'void'`, [po.supplier_id, norm])).rowCount) throw new ConflictException({ code: 'duplicate_invoice' });
      const net = d.lines.reduce((s, l) => s + lineCents(l.qty, l.unitPrice), 0), tax = toCents(d.tax ?? 0), total = net + tax;
      if (!d.confirmNotDuplicate && (await q.query(`select 1 from supplier_invoices where supplier_id=$1 and total=$2 and invoice_date=$3 and status<>'void'`, [po.supplier_id, fromCents(total), d.invoiceDate])).rowCount) throw new ConflictException({ code: 'possible_duplicate_invoice' });
      const reasons = await this.evaluate(q, u.companyId, d.poId, d.lines);
      const status = reasons.length ? 'on_hold' : 'matched';
      const inv = (await q.query(`insert into supplier_invoices(company_id,supplier_id,po_id,invoice_no,invoice_no_norm,invoice_date,due_date,net,tax,total,status,hold_reasons,recorded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
        [u.companyId, po.supplier_id, d.poId, d.invoiceNo.trim(), norm, d.invoiceDate, d.dueDate ?? null, fromCents(net), fromCents(tax), fromCents(total), status, JSON.stringify(reasons), u.id])).rows[0];
      for (const l of d.lines) await q.query('insert into supplier_invoice_lines(invoice_id,po_line_id,qty,unit_price) values ($1,$2,$3,$4)', [inv.id, l.poLineId, l.qty, l.unitPrice]);
      if (status === 'matched') await this.reserve(q, d.lines.map(l => ({ po_line_id: l.poLineId, qty: String(l.qty) })));
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'supplier_invoice.recorded', entityType: 'supplier_invoice', entityId: inv.id, after: { invoiceNo: d.invoiceNo, total: fromCents(total), status, reasons: reasons.map(r => r.code) } });
      return { id: inv.id, status, total: fromCents(total), reasons };
    });
  }

  private async lock(q: Queryable, u: AuthUser, id: string) {
    const i = (await q.query('select * from supplier_invoices where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!i) throw new NotFoundException({ code: 'invoice_not_found' });
    return i;
  }

  /** Asks an approver to accept a price difference. Quantity problems cannot be overridden. */
  async requestException(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'procurement.invoice.record');
    return this.db.tx(async q => {
      const i = await this.lock(q, u, id);
      if (i.status !== 'on_hold') throw new ConflictException({ code: 'invoice_not_on_hold' });
      if ((i.hold_reasons as Reason[]).some(r => r.code === 'quantity_exceeds_received')) throw new ConflictException({ code: 'quantity_not_overridable' });
      if (i.approval_id) throw new ConflictException({ code: 'exception_already_requested' });
      const req = await this.approvals.request(q, u, INVOICE_EXCEPTION, { invoiceId: id }, { amount: Number(i.total), reason });
      await q.query('update supplier_invoices set approval_id=$2 where id=$1', [id, req.id]);
      return { id, approvalId: req.id };
    });
  }

  /** Sends a matched invoice for payment approval. Everything the posting needs is checked now so approval cannot fail later for configuration reasons. */
  async submit(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'procurement.invoice.record');
    return this.db.tx(async q => {
      const i = await this.lock(q, u, id);
      if (i.status !== 'matched') throw new ConflictException({ code: 'invoice_not_matched' });
      if ((await q.query(`select 1 from finance_outbox o join goods_receipts g on g.id::text=o.ref_id where o.type='goods_receipt' and g.po_id=$1 and o.status<>'posted'`, [i.po_id])).rowCount) throw new ConflictException({ code: 'receipt_not_posted' });
      await this.journal.mapped(q, u.companyId, 'goods_received_not_invoiced'); await this.journal.mapped(q, u.companyId, 'supplier_payable');
      if (toCents(i.tax) > 0) await this.journal.mapped(q, u.companyId, 'input_tax_receivable');
      if ((await this.variance(q, i)) !== 0) await this.journal.mapped(q, u.companyId, 'purchase_price_variance');
      const req = await this.approvals.request(q, u, SUPPLIER_INVOICE, { invoiceId: id }, { amount: Number(i.total), reason: `Supplier invoice ${i.invoice_no}` });
      await q.query(`update supplier_invoices set status='pending_approval', approval_id=$2 where id=$1`, [id, req.id]);
      return { id, status: 'pending_approval', approvalId: req.id };
    });
  }

  /** Goods are carried at order price: the difference between invoice net and (quantity x order price) is price variance. */
  private async grniValue(q: Queryable, i: any) {
    const rows = (await q.query('select l.qty, p.unit_price from supplier_invoice_lines l join purchase_order_lines p on p.id=l.po_line_id where l.invoice_id=$1', [i.id])).rows;
    return rows.reduce((s: number, r: any) => s + lineCents(r.qty, r.unit_price), 0);
  }
  private async variance(q: Queryable, i: any) { return toCents(i.net) - (await this.grniValue(q, i)); }

  private async post(q: Queryable, i: any): Promise<string> {
    const m = (k: string) => this.journal.mapped(q, i.company_id, k);
    const grni = await this.grniValue(q, i), variance = toCents(i.net) - grni, tax = toCents(i.tax), total = toCents(i.total);
    const party = { type: 'supplier' as const, id: i.supplier_id };
    const lines: LineIn[] = [
      { accountId: await m('goods_received_not_invoiced'), debitCents: grni, memo: `Goods received, invoice ${i.invoice_no}` },
      ...(variance > 0 ? [{ accountId: await m('purchase_price_variance'), debitCents: variance, memo: 'Price above order' }] : []),
      ...(variance < 0 ? [{ accountId: await m('purchase_price_variance'), creditCents: -variance, memo: 'Price below order' }] : []),
      ...(tax > 0 ? [{ accountId: await m('input_tax_receivable'), debitCents: tax, memo: 'Input tax' }] : []),
      { accountId: await m('supplier_payable'), creditCents: total, memo: `Supplier invoice ${i.invoice_no}`, party },
    ];
    const tz = await this.settings.getValue<string>(q, i.company_id, 'company.timezone');
    const e = await this.journal.postNow(q, { companyId: i.company_id, date: localDate(new Date(), tz), memo: `Supplier invoice ${i.invoice_no}`, sourceType: 'supplier_invoice', sourceId: i.id, userId: i.recorded_by, lines });
    return e.id;
  }

  /** Only invoices that were never approved can be voided; an approved one needs a reversal by accounting. */
  async voidInvoice(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'procurement.invoice.record');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const i = await this.lock(q, u, id);
      if (!['on_hold', 'matched', 'rejected'].includes(i.status)) throw new ConflictException({ code: 'invoice_locked' });
      if (i.status === 'matched') await this.release(q, id, 'void', 'matched');
      else await q.query(`update supplier_invoices set status='void' where id=$1`, [id]);
      await q.query('update supplier_invoices set void_reason=$2 where id=$1', [id, reason]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'supplier_invoice.voided', entityType: 'supplier_invoice', entityId: id, reason });
      return { id, status: 'void' };
    });
  }

  async pay(u: AuthUser, id: string, d: { method: 'cash' | 'bank'; sourceAccountId: string; reference: string }) {
    await this.authz.assert(u.id, 'procurement.pay');
    return this.db.tx(async q => {
      const i = await this.lock(q, u, id);
      if (i.status !== 'approved') throw new ConflictException({ code: 'invoice_not_approved' });
      if (i.recorded_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      // Nor does whoever approved the invoice or its price/quantity exception.
      if ((await approvalParticipants(q, u.companyId, [SUPPLIER_INVOICE, INVOICE_EXCEPTION], 'invoiceId', id)).includes(u.id)) throw new ForbiddenException({ code: 'separation_of_duties' });
      const cents = toCents(i.total);
      const session = await this.treasury.resolvePaymentSource(q, u.companyId, d.sourceAccountId, d.method, cents);
      const tz = await this.settings.getValue<string>(q, u.companyId, 'company.timezone');
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: localDate(new Date(), tz), memo: `Supplier payment, invoice ${i.invoice_no} (${d.reference})`, sourceType: 'supplier_payment', sourceId: id, userId: u.id,
        lines: [{ accountId: await this.journal.mapped(q, u.companyId, 'supplier_payable'), debitCents: cents, party: { type: 'supplier', id: i.supplier_id } }, { accountId: d.sourceAccountId, creditCents: cents }] });
      await this.treasury.recordCashPayment(q, session, cents, `Supplier invoice ${i.invoice_no}`, e.id, u.id);
      await q.query('insert into supplier_payments(invoice_id,supplier_id,amount,method,reference,entry_id,paid_by) values ($1,$2,$3,$4,$5,$6,$7)', [id, i.supplier_id, fromCents(cents), d.method, d.reference, e.id, u.id]);
      await q.query(`update supplier_invoices set status='paid' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'supplier_invoice.paid', entityType: 'supplier_invoice', entityId: id, after: { amount: fromCents(cents), entryNo: e.entryNo } });
      return { id, status: 'paid', entryNo: e.entryNo };
    });
  }

  async list(u: AuthUser, status?: string, supplierId?: string) {
    await this.authz.assert(u.id, 'procurement.read');
    return (await this.db.query(`select id, supplier_id, po_id, invoice_no, invoice_date, due_date, net::text, tax::text, total::text, status, hold_reasons from supplier_invoices where company_id=$1 and ($2::text is null or status=$2) and ($3::uuid is null or supplier_id=$3) order by created_at desc ${pageSql(300)}`, [u.companyId, status ?? null, supplierId ?? null])).rows;
  }
  async get(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'procurement.read');
    const i = (await this.db.query('select * from supplier_invoices where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!i) throw new NotFoundException({ code: 'invoice_not_found' });
    i.lines = (await this.db.query('select l.po_line_id, l.qty::text, l.unit_price::text, p.unit_price::text as order_price from supplier_invoice_lines l join purchase_order_lines p on p.id=l.po_line_id where l.invoice_id=$1', [id])).rows;
    return i;
  }
}
