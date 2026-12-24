import { Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { JournalService } from '../accounting/journal.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

@Injectable()
export class ProcurementReportsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly journal: JournalService) {}

  /** Approved, unpaid invoices grouped by days past due (due date, or invoice date when none was given). */
  async apAging(u: AuthUser, asOf: string) {
    await this.authz.assert(u.id, 'procurement.read');
    const rows = (await this.db.query(
      `select i.id, i.supplier_id, s.name as supplier, i.invoice_no, i.total::text, coalesce(i.due_date, i.invoice_date)::text as due,
              ($2::date - coalesce(i.due_date, i.invoice_date))::int as days_past_due
         from supplier_invoices i join suppliers s on s.id=i.supplier_id where i.company_id=$1 and i.status='approved' order by due`, [u.companyId, asOf])).rows;
    const buckets: Record<string, number> = { not_due: 0, d1_30: 0, d31_60: 0, d61_90: 0, over_90: 0 };
    for (const r of rows) {
      const d = r.days_past_due, k = d <= 0 ? 'not_due' : d <= 30 ? 'd1_30' : d <= 60 ? 'd31_60' : d <= 90 ? 'd61_90' : 'over_90';
      buckets[k] += toCents(r.total);
    }
    return { asOf, buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, fromCents(v)])), total: fromCents(Object.values(buckets).reduce((a, b) => a + b, 0)), invoices: rows };
  }

  /** What we owe each supplier, straight from the ledger (credit minus debit on the supplier-payable account). */
  async balances(u: AuthUser) {
    await this.authz.assert(u.id, 'procurement.read');
    const payable = await this.journal.mapped(this.db, u.companyId, 'supplier_payable');
    return (await this.db.query(
      `select s.id as supplier_id, s.name, sum(l.credit - l.debit)::text as owed from journal_lines l join journal_entries e on e.id=l.entry_id and e.status='posted'
         join suppliers s on s.id=l.party_id where l.account_id=$1 and l.party_type='supplier' group by s.id order by s.name`, [payable])).rows;
  }

  /** On-time = an order whose last receipt came on or before its expected date. Only orders with an expected date and fully received count. */
  async performance(u: AuthUser) {
    await this.authz.assert(u.id, 'procurement.read');
    return (await this.db.query(
      `select s.id as supplier_id, s.name,
         (select count(*)::int from purchase_orders p where p.supplier_id=s.id and p.status in ('issued','partially_received','received')) as orders,
         (select count(*)::int from purchase_orders p where p.supplier_id=s.id and p.status='received' and p.expected_date is not null) as measured_orders,
         (select count(*)::int from purchase_orders p where p.supplier_id=s.id and p.status='received' and p.expected_date is not null
            and (select max(g.created_at)::date from goods_receipts g where g.po_id=p.id) <= p.expected_date) as on_time_orders,
         (select coalesce(sum(l.received_qty),0)::text from purchase_order_lines l join purchase_orders p on p.id=l.po_id where p.supplier_id=s.id) as accepted_qty,
         (select coalesce(sum(l.rejected_qty),0)::text from purchase_order_lines l join purchase_orders p on p.id=l.po_id where p.supplier_id=s.id) as rejected_qty,
         (select coalesce(sum(i.net - (select coalesce(sum(round(il.qty * pl.unit_price, 2)),0) from supplier_invoice_lines il join purchase_order_lines pl on pl.id=il.po_line_id where il.invoice_id=i.id)),0)::text
            from supplier_invoices i where i.supplier_id=s.id and i.status in ('approved','paid')) as price_variance
       from suppliers s where s.company_id=$1 order by s.name`, [u.companyId])).rows;
  }
}
