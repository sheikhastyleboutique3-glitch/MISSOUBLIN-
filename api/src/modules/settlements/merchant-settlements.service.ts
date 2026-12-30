import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { localDate } from '../../common/zoned';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { JournalService } from '../accounting/journal.service';
import { TreasuryService } from '../accounting/treasury.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { MerchantsService } from '../merchants/merchants.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

export const MERCHANT_SETTLEMENT = 'merchant_settlement', MERCHANT_ADJUSTMENT = 'merchant_adjustment';
interface Calc { lines: { journalLineId: string; kind: string; orderId: string | null; amount: number; sales: number; commission: number }[]; sales: number; commission: number; refunds: number; adjustments: number; fees: number; net: number }

/**
 * A settlement is a set of ledger lines on the merchant-payable account that nobody has settled yet.
 * Because it is built from the ledger, it always agrees with the books and can never count a sale twice.
 */
@Injectable()
export class MerchantSettlementsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService,
    private readonly journal: JournalService, private readonly treasury: TreasuryService, private readonly settings: SettingsService, private readonly notifications: NotificationsService, private readonly merchants: MerchantsService) {}

  onModuleInit() {
    this.approvals.register(MERCHANT_SETTLEMENT,
      async (q, req) => { const r = await q.query(`update merchant_settlements set status='approved', approved_at=now() where id=$1 and status='pending_approval' returning id`, [(req.payload as any).settlementId]); if (!r.rowCount) throw new Error('settlement is no longer pending'); },
      async (q, req) => { await q.query(`update merchant_settlements set status='draft', approval_id=null where id=$1 and status='pending_approval'`, [(req.payload as any).settlementId]); },
      async (q, req, actorId) => { // whoever calculated the settlement cannot approve it
        const s = (await q.query('select created_by from merchant_settlements where id=$1', [(req.payload as any).settlementId])).rows[0];
        if (s?.created_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
    this.approvals.register(MERCHANT_ADJUSTMENT, async (q, req) => {
      const a = (await q.query(`update merchant_adjustments set status='approved' where id=$1 and status='pending' returning *`, [(req.payload as any).adjustmentId])).rows[0];
      if (!a) throw new Error('adjustment is no longer pending');
      const payable = await this.journal.mapped(q, a.company_id, 'merchant_payable'); const cents = toCents(a.amount);
      const tz = await this.settings.getValue<string>(q, a.company_id, 'company.timezone');
      const party = { type: 'merchant' as const, id: a.merchant_id };
      const e = await this.journal.postNow(q, { companyId: a.company_id, date: localDate(new Date(), tz), memo: `Merchant ${a.kind}: ${a.reason}`, sourceType: 'merchant_adjustment', sourceId: a.id, userId: req.requested_by,
        lines: a.kind === 'credit' ? [{ accountId: a.counter_account_id, debitCents: cents }, { accountId: payable, creditCents: cents, party }] : [{ accountId: payable, debitCents: cents, party }, { accountId: a.counter_account_id, creditCents: cents }] });
      await q.query('update merchant_adjustments set entry_id=$2 where id=$1', [a.id, e.id]);
    }, async (q, req) => { await q.query(`update merchant_adjustments set status='rejected' where id=$1 and status='pending'`, [(req.payload as any).adjustmentId]); });
  }

  /** A credit raises what we owe the merchant; a debit or a fee lowers it. Needs the payable mapping, checked now so the approval cannot fail later. */
  async requestAdjustment(u: AuthUser, d: { merchantId: string; kind: 'credit' | 'debit' | 'fee'; amount: number; reason: string; counterAccountId: string }) {
    await this.authz.assert(u.id, 'settlements.prepare');
    return this.db.tx(async q => {
      if (!(await q.query(`select 1 from merchants where id=$1 and company_id=$2`, [d.merchantId, u.companyId])).rowCount) throw new NotFoundException({ code: 'merchant_not_found' });
      if (!(await q.query(`select 1 from accounts where id=$1 and company_id=$2 and allow_posting and active`, [d.counterAccountId, u.companyId])).rowCount) throw new BadRequestException({ code: 'account_not_postable' });
      await this.journal.mapped(q, u.companyId, 'merchant_payable');
      const a = (await q.query(`insert into merchant_adjustments(company_id,merchant_id,kind,amount,reason,counter_account_id,requested_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [u.companyId, d.merchantId, d.kind, d.amount, d.reason, d.counterAccountId, u.id])).rows[0];
      const req = await this.approvals.request(q, u, MERCHANT_ADJUSTMENT, { adjustmentId: a.id }, { amount: d.amount, reason: `${d.kind}: ${d.reason}` });
      await q.query('update merchant_adjustments set approval_id=$2 where id=$1', [a.id, req.id]);
      return { adjustmentId: a.id, approvalId: req.id };
    });
  }

  private async calc(q: Queryable, companyId: string, merchantId: string, upTo: string): Promise<Calc> {
    const payable = await this.journal.mapped(q, companyId, 'merchant_payable');
    const rows = (await q.query(
      `select l.id, l.debit, l.credit, e.source_type, e.source_id from journal_lines l join journal_entries e on e.id=l.entry_id and e.status='posted'
        where l.account_id=$1 and l.party_type='merchant' and l.party_id=$2 and e.entry_date <= $3 and e.source_type <> 'merchant_settlement'
          and not exists (select 1 from merchant_settlement_lines sl where sl.journal_line_id=l.id) order by e.entry_date, e.entry_no, l.line_no`, [payable, merchantId, upTo])).rows;
    const c: Calc = { lines: [], sales: 0, commission: 0, refunds: 0, adjustments: 0, fees: 0, net: 0 };
    for (const r of rows) {
      const amount = toCents(r.credit) - toCents(r.debit); let kind = 'other', orderId: string | null = null, sales = 0, commission = 0;
      if (r.source_type === 'order_completed') {
        const o = (await q.query('select id, subtotal from orders where id=$1', [r.source_id])).rows[0]; kind = 'order'; orderId = o.id; sales = toCents(o.subtotal); commission = sales - amount;
        c.sales += sales; c.commission += commission;
      } else if (r.source_type === 'refund_payout') { kind = 'refund'; c.refunds += -amount; }
      else if (r.source_type === 'merchant_adjustment') {
        const a = (await q.query('select kind from merchant_adjustments where id=$1', [r.source_id])).rows[0];
        if (a?.kind === 'fee') { kind = 'fee'; c.fees += -amount; } else { kind = 'adjustment'; c.adjustments += amount; }
      } else c.adjustments += amount; // e.g. a reversal: shown with adjustments so the totals still add up to the ledger
      c.lines.push({ journalLineId: r.id, kind, orderId, amount, sales, commission });
    }
    c.net = c.lines.reduce((s, l) => s + l.amount, 0);
    return c;
  }
  private out(c: Calc) { return { sales: fromCents(c.sales), commission: fromCents(c.commission), refunds: fromCents(c.refunds), adjustments: fromCents(c.adjustments), fees: fromCents(c.fees), net: fromCents(c.net), lines: c.lines.length }; }

  /** Without a date, "up to today" means today in the COMPANY's time zone (the zone the ledger dates are in), not in UTC. */
  async preview(u: AuthUser, merchantId: string, upToIn?: string) {
    await this.authz.assert(u.id, 'settlements.read');
    if (upToIn !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(upToIn)) throw new BadRequestException({ code: 'period_invalid' });
    const upTo = upToIn ?? localDate(new Date(), await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone'));
    if (!(await this.db.query('select 1 from merchants where id=$1 and company_id=$2', [merchantId, u.companyId])).rowCount) throw new NotFoundException({ code: 'merchant_not_found' });
    const awaiting = (await this.db.query(`select count(*)::int as n from finance_outbox o join orders ord on ord.id::text=o.ref_id where o.company_id=$1 and o.type='order_completed' and o.status <> 'posted' and ord.merchant_id=$2`, [u.companyId, merchantId])).rows[0].n;
    return { ...this.out(await this.calc(this.db, u.companyId, merchantId, upTo)), ordersAwaitingAccounting: awaiting }; // orders not yet posted are not settled
  }

  async create(u: AuthUser, merchantId: string, upTo: string) {
    await this.authz.assert(u.id, 'settlements.prepare');
    return this.db.tx(async q => {
      if (!(await q.query('select 1 from merchants where id=$1 and company_id=$2 for update', [merchantId, u.companyId])).rowCount) throw new NotFoundException({ code: 'merchant_not_found' });
      if ((await q.query(`select 1 from merchant_settlements where merchant_id=$1 and status in ('draft','pending_approval','approved')`, [merchantId])).rowCount) throw new ConflictException({ code: 'settlement_open' });
      const c = await this.calc(q, u.companyId, merchantId, upTo);
      if (c.net <= 0) throw new ConflictException({ code: 'nothing_payable', net: fromCents(c.net) }); // a negative or zero balance is carried forward, never paid
      const s = (await q.query(`insert into merchant_settlements(company_id,merchant_id,up_to,sales,commission,refunds,adjustments,fees,net,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [u.companyId, merchantId, upTo, fromCents(c.sales), fromCents(c.commission), fromCents(c.refunds), fromCents(c.adjustments), fromCents(c.fees), fromCents(c.net), u.id])).rows[0];
      for (const l of c.lines) await q.query('insert into merchant_settlement_lines(settlement_id,journal_line_id,kind,order_id,amount,sales,commission) values ($1,$2,$3,$4,$5,$6,$7)', [s.id, l.journalLineId, l.kind, l.orderId, fromCents(l.amount), fromCents(l.sales), fromCents(l.commission)]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'settlement.merchant.created', entityType: 'merchant_settlement', entityId: s.id, after: { merchantId, ...this.out(c) } });
      return { id: s.id, ...this.out(c) };
    });
  }

  private async lock(q: Queryable, u: AuthUser, id: string) {
    const s = (await q.query('select * from merchant_settlements where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!s) throw new NotFoundException({ code: 'settlement_not_found' });
    return s;
  }
  async submit(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'settlements.prepare');
    return this.db.tx(async q => {
      const s = await this.lock(q, u, id);
      if (s.status !== 'draft') throw new ConflictException({ code: 'settlement_not_draft' });
      const req = await this.approvals.request(q, u, MERCHANT_SETTLEMENT, { settlementId: id }, { amount: Number(s.net), reason: `Merchant settlement up to ${String(s.up_to).slice(0, 10)}` });
      await q.query(`update merchant_settlements set status='pending_approval', approval_id=$2 where id=$1`, [id, req.id]);
      return { id, status: 'pending_approval', approvalId: req.id };
    });
  }
  async cancel(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'settlements.prepare');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const s = await this.lock(q, u, id);
      if (!['draft', 'pending_approval'].includes(s.status)) throw new ConflictException({ code: 'settlement_locked' });
      await q.query('delete from merchant_settlement_lines where settlement_id=$1', [id]); // the ledger lines become available again
      await q.query(`update merchant_settlements set status='cancelled' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'settlement.merchant.cancelled', entityType: 'merchant_settlement', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }
  async pay(u: AuthUser, id: string, d: { method: 'cash' | 'bank'; sourceAccountId: string; reference: string }) {
    await this.authz.assert(u.id, 'settlements.pay');
    return this.db.tx(async q => {
      const s = await this.lock(q, u, id);
      if (s.status !== 'approved') throw new ConflictException({ code: 'settlement_not_approved' });
      if (s.created_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      const cents = toCents(s.net);
      const session = await this.treasury.resolvePaymentSource(q, u.companyId, d.sourceAccountId, d.method, cents);
      const tz = await this.settings.getValue<string>(q, u.companyId, 'company.timezone');
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: localDate(new Date(), tz), memo: `Merchant settlement paid (${d.reference})`, sourceType: 'merchant_settlement', sourceId: id, userId: u.id,
        lines: [{ accountId: await this.journal.mapped(q, u.companyId, 'merchant_payable'), debitCents: cents, party: { type: 'merchant', id: s.merchant_id } }, { accountId: d.sourceAccountId, creditCents: cents }] });
      await this.treasury.recordCashPayment(q, session, cents, `Merchant settlement ${id}`, e.id, u.id);
      await q.query(`update merchant_settlements set status='paid', paid_by=$2, paid_at=now(), payment_method=$3, payment_reference=$4, entry_id=$5 where id=$1`, [id, u.id, d.method, d.reference, e.id]);
      const owners = (await q.query(`select user_id from merchant_users where merchant_id=$1 and role in ('owner','manager')`, [s.merchant_id])).rows;
      for (const o of owners) await this.notifications.notify(q, o.user_id, 'settlement_paid', { amount: fromCents(cents) });
      return { id, status: 'paid', entryNo: e.entryNo };
    });
  }

  async list(u: AuthUser, merchantId?: string) {
    await this.authz.assert(u.id, 'settlements.read');
    return (await this.db.query(`select s.id, s.merchant_id, m.name as merchant_name, s.up_to, s.status, s.sales::text, s.commission::text, s.refunds::text, s.adjustments::text, s.fees::text, s.net::text, s.created_by, s.paid_at from merchant_settlements s join merchants m on m.id=s.merchant_id where s.company_id=$1 and ($2::uuid is null or s.merchant_id=$2) order by s.created_at desc ${pageSql(200)}`, [u.companyId, merchantId ?? null])).rows;
  }
  private async detail(id: string, where: string, params: unknown[]) {
    const s = (await this.db.query(`select * from merchant_settlements where id=$1 and ${where}`, [id, ...params])).rows[0];
    if (!s) throw new NotFoundException({ code: 'settlement_not_found' });
    s.lines = (await this.db.query(`select sl.kind, sl.amount::text, sl.sales::text, sl.commission::text, o.order_no from merchant_settlement_lines sl left join orders o on o.id=sl.order_id where sl.settlement_id=$1 order by sl.kind, o.order_no`, [id])).rows;
    return s;
  }
  async get(u: AuthUser, id: string) { await this.authz.assert(u.id, 'settlements.read'); return this.detail(id, 'company_id=$2', [u.companyId]); }

  // ---- the merchant's own statements (owner/manager only: it is money data) ----
  async mineList(u: AuthUser) {
    const c = await this.merchants.context(u, { write: true, approved: false });
    return (await this.db.query(`select id, up_to, status, sales::text, commission::text, refunds::text, adjustments::text, fees::text, net::text, paid_at, payment_reference from merchant_settlements where merchant_id=$1 and status in ('approved','paid') order by created_at desc`, [c.merchantId])).rows;
  }
  async mineGet(u: AuthUser, id: string) {
    const c = await this.merchants.context(u, { write: true, approved: false });
    return this.detail(id, `merchant_id=$2 and status in ('approved','paid')`, [c.merchantId]);
  }
  /** What the company owes a merchant right now, straight from the ledger. */
  async balances(u: AuthUser) {
    await this.authz.assert(u.id, 'settlements.read');
    const payable = await this.journal.mapped(this.db, u.companyId, 'merchant_payable');
    return (await this.db.query(`select m.id as merchant_id, m.name, sum(l.credit - l.debit)::text as owed from journal_lines l join journal_entries e on e.id=l.entry_id and e.status='posted' join merchants m on m.id=l.party_id where l.account_id=$1 and l.party_type='merchant' group by m.id order by m.name`, [payable])).rows;
  }
}
