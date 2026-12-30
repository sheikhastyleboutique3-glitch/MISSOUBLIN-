import { pageSql } from '../../common/paging';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { toCents } from '../../common/money';
import { localDate } from '../../common/zoned';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';
import { JournalService, LineIn } from './journal.service';
import { receiptValues } from '../procurement/util';

/** Business modules call enqueue() inside their own transaction; the accountant posts later with process(). */
@Injectable()
export class FinanceOutboxService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly journal: JournalService, private readonly settings: SettingsService) {}

  async enqueue(q: Queryable, companyId: string, type: string, refId: string, payload: Record<string, unknown>) {
    await q.query('insert into finance_outbox(company_id,type,ref_id,payload) values ($1,$2,$3,$4) on conflict (type, ref_id) do nothing', [companyId, type, refId, JSON.stringify(payload)]);
  }

  private async dateOf(q: Queryable, companyId: string, iso: string) { return localDate(new Date(iso), await this.settings.getValue<string>(q, companyId, 'company.timezone')); }

  private async build(q: Queryable, companyId: string, ev: { type: string; ref_id: string; payload: any }): Promise<{ date: string; memo: string; sourceType: string; lines: LineIn[] }> {
    const m = (key: string) => this.journal.mapped(q, companyId, key);
    const block = (code: string) => { throw new ConflictException({ code }); };
    if (ev.type === 'order_completed') {
      const o = (await q.query('select o.*, mc.commission_rate from orders o join merchants mc on mc.id=o.merchant_id where o.id=$1', [ev.ref_id])).rows[0];
      if (o.commission_rate === null) block('commission_not_set');        // we never guess a commission
      const discount = toCents(o.discount_total);
      // A discount is the company's own cost (platform-funded coupons only). It needs the accountant's expense account and a recorded coupon redemption behind it.
      if (discount > 0 && !(await q.query('select 1 from promotion_redemptions where order_id=$1', [o.id])).rowCount) block('discount_without_promotion');
      const subtotal = toCents(o.subtotal), delivery = toCents(o.delivery_fee), tax = toCents(o.tax_total), total = toCents(o.total);
      const commission = Math.round((subtotal * Number(o.commission_rate)) / 100);
      const lines: LineIn[] = [
        { accountId: await m('cash_with_drivers'), debitCents: total, memo: `Cash collected, ${o.order_no}` },
        ...(discount > 0 ? [{ accountId: await m('promotion_expense'), debitCents: discount, memo: `Coupon discount, ${o.order_no}` }] : []),
        { accountId: await m('merchant_payable'), creditCents: subtotal - commission, memo: `Merchant share, ${o.order_no}`, party: { type: 'merchant', id: o.merchant_id } },
        ...(commission > 0 ? [{ accountId: await m('commission_revenue'), creditCents: commission, memo: `Commission ${o.commission_rate}%` }] : []),
        ...(delivery > 0 ? [{ accountId: await m('delivery_revenue'), creditCents: delivery, memo: 'Delivery fee' }] : []),
        ...(tax > 0 ? [{ accountId: await m('tax_payable'), creditCents: tax, memo: 'Tax collected' }] : []),
      ];
      return { date: await this.dateOf(q, companyId, ev.payload.at), memo: `Order ${o.order_no} delivered and paid in cash`, sourceType: 'order_completed', lines };
    }
    if (ev.type === 'payroll_paid') {
      const r = (await q.query('select * from payroll_runs where id=$1', [ev.ref_id])).rows[0];
      const a = (await q.query(
        `select coalesce(sum(i.gross),0)::text as gross, coalesce(sum(i.reimbursements),0)::text as reimb, coalesce(sum(i.net),0)::text as net, coalesce(sum(i.employer_cost),0)::text as employer,
                (select coalesce(sum(l.amount),0)::text from payroll_lines l join payroll_items i2 on i2.id=l.item_id where i2.run_id=$1 and l.kind='deduction' and l.code='absence') as absence,
                (select coalesce(sum(l.amount),0)::text from payroll_lines l join payroll_items i2 on i2.id=l.item_id where i2.run_id=$1 and l.kind='deduction' and l.source='advance') as advance
           from payroll_items i where i.run_id=$1`, [ev.ref_id])).rows[0];
      const gross = toCents(a.gross), reimb = toCents(a.reimb), net = toCents(a.net), employer = toCents(a.employer), absence = toCents(a.absence), advance = toCents(a.advance);
      const withheld = toCents((await q.query('select deductions_total from (select coalesce(sum(deductions_total),0) as deductions_total from payroll_items where run_id=$1) x', [ev.ref_id])).rows[0].deductions_total) - absence - advance;
      const bank = await m(r.payment_method === 'cash' ? 'payroll_cash' : 'payroll_bank');
      const lines: LineIn[] = [
        { accountId: await m('salary_expense'), debitCents: gross + reimb - absence, memo: 'Salaries and reimbursements (net of absences)' },
        ...(employer > 0 ? [{ accountId: await m('employer_charges_expense'), debitCents: employer, memo: 'Employer charges' }, { accountId: await m('employer_charges_payable'), creditCents: employer, memo: 'Employer charges due' }] : []),
        ...(withheld > 0 ? [{ accountId: await m('payroll_withholdings_payable'), creditCents: withheld, memo: 'Withheld from employees' }] : []),
        ...(advance > 0 ? [{ accountId: await m('advances_receivable'), creditCents: advance, memo: 'Salary advances recovered' }] : []),
        { accountId: bank, creditCents: net, memo: `Net pay, ${r.payment_reference}` },
      ];
      return { date: await this.dateOf(q, companyId, ev.payload.at), memo: `Payroll ${String(r.period_start).slice(0, 7)} paid`, sourceType: 'payroll_paid', lines };
    }
    if (ev.type === 'goods_receipt') {
      // Stock lines go to the inventory asset, service/expense lines to their expense account; the other side is "goods received not invoiced" until the supplier invoice arrives.
      const values = await receiptValues(q, ev.ref_id);
      const byAccount = new Map<string, number>(); let total = 0;
      for (const v of values) {
        const acc = v.itemId ? await m('inventory_asset') : v.expenseAccountId!;
        byAccount.set(acc, (byAccount.get(acc) ?? 0) + v.cents); total += v.cents;
      }
      const lines: LineIn[] = [...[...byAccount].filter(([, c]) => c > 0).map(([accountId, c]) => ({ accountId, debitCents: c, memo: `Goods received, ${ev.payload.grnNo}` })), { accountId: await m('goods_received_not_invoiced'), creditCents: total, memo: `Received not invoiced, ${ev.payload.grnNo}` }];
      if (total <= 0) block('nothing_to_post');
      return { date: await this.dateOf(q, companyId, ev.payload.at), memo: `Goods receipt ${ev.payload.grnNo}`, sourceType: 'goods_receipt', lines };
    }
    throw new ConflictException({ code: 'unknown_event_type' });
  }

  /** Tries every pending or blocked event. A problem blocks only that event, with its reason, and never loses it. */
  async process(u: AuthUser) {
    await this.authz.assert(u.id, 'accounting.post');
    return this.processFor(u.companyId, u.id);
  }

  /** Posts every waiting event. `userId` is null when the scheduler does it. */
  async processFor(companyId: string, userId: string | null) {
    const u = { companyId, id: userId };
    const events = (await this.db.query(`select * from finance_outbox where company_id=$1 and status in ('pending','blocked') order by created_at, id`, [u.companyId])).rows;
    let posted = 0, blocked = 0;
    for (const ev of events) {
      try {
        await this.db.tx(async q => {
          const e = await this.build(q, u.companyId, ev);
          const r = await this.journal.postNow(q, { companyId: u.companyId, date: e.date, memo: e.memo, sourceType: e.sourceType, sourceId: ev.ref_id, userId: u.id, lines: e.lines });
          await q.query(`update finance_outbox set status='posted', entry_id=$2, blocked_reason=null, processed_at=now() where id=$1`, [ev.id, r.id]);
          if (ev.type === 'payroll_paid') await q.query('update payroll_runs set journal_entry_id=$2 where id=$1', [ev.ref_id, r.id]);
        });
        posted++;
      } catch (err: any) {
        const resp = typeof err.getResponse === 'function' ? err.getResponse() : null;
        const reason = resp?.code ? `${resp.code}${resp.key ? ':' + resp.key : ''}` : String(err.message).slice(0, 200);
        await this.db.query(`update finance_outbox set status='blocked', blocked_reason=$2, processed_at=now() where id=$1`, [ev.id, reason]);
        blocked++;
      }
    }
    return { posted, blocked };
  }

  async list(u: AuthUser, status?: string) {
    await this.authz.assert(u.id, 'accounting.read');
    return (await this.db.query(`select id, type, ref_id, status, blocked_reason, entry_id, created_at, processed_at from finance_outbox where company_id=$1 and ($2::text is null or status=$2) order by created_at desc ${pageSql(300)}`, [u.companyId, status ?? null])).rows;
  }
}
