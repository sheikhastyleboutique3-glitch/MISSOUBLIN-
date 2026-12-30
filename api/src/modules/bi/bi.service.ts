import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { localDate, zonedInstant, addDays } from '../../common/zoned';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';
import { JournalService } from '../accounting/journal.service';
import { toCsv } from '../../common/csv';

export interface Metric { key: string; label: string; value: number | string | null; unit: 'count' | 'DZD' | 'percent' | 'minutes' | 'points'; definition: string;
  /** Only for figures measured over the period: the same figure over the period of equal length just before, and the change. */
  previous?: number | string | null; change?: Change | null }
/** percent: relative change of the value, in %. points: difference between two percentages, in percentage points. null when it cannot be computed. */
export interface Change { kind: 'percent' | 'points'; value: number }
interface Section { key: string; title: string; metrics: Metric[]; lists?: Record<string, unknown[]> }
const m = (key: string, label: string, value: number | string | null, unit: Metric['unit'], definition: string): Metric => ({ key, label, value, unit, definition });
/** A ratio is "no data" (null) when there is nothing to divide by, never zero: zero would claim a measurement that was not made. */
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
/** Figures that are measured over the chosen period. Everything else is a picture of now (open tickets, balances...) and has no "before". */
export const PERIOD_METRICS = new Set(['orders_placed', 'orders_completed', 'gmv_completed', 'average_order_value', 'cancellation_rate', 'discounts_given', 'new_customers',
  'deliveries_delivered', 'deliveries_failed', 'delivery_success_rate', 'avg_delivery_minutes', 'tickets_opened', 'coupons_used', 'discount_given', 'points_earned', 'points_redeemed']);
/** The change from the previous period. A rate compares in points; anything else in percent of the previous value, and only when that value is above zero. */
export function changeOf(unit: Metric['unit'], now: number | string | null, before: number | string | null): Change | null {
  if (now === null || before === null) return null;
  const a = Number(now), b = Number(before); if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (unit === 'percent') return { kind: 'points', value: Math.round((a - b) * 10) / 10 };
  return b > 0 ? { kind: 'percent', value: Math.round(((a - b) / b) * 1000) / 10 } : null;
}

/**
 * Read-only dashboard. Every number is computed from the live tables at the moment of the request: nothing is stored, estimated, forecast or rounded for effect.
 * Each metric carries its own definition. A section appears only if the reader holds the permission for that domain, so the dashboard can never show
 * someone more than the underlying screens would. Where a value cannot be measured (for example an average over zero orders) it is null, not 0.
 */
@Injectable()
export class BiService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly settings: SettingsService, private readonly journal: JournalService) {}

  private async can(u: AuthUser, perm: string) { return this.authz.has(await this.authz.scopeFor(u.id, perm)); }

  /** Period is whole calendar days in company time, from-inclusive to to-inclusive, at most 366 days, default the last 30 days. */
  private async period(u: AuthUser, from?: string, to?: string) {
    const tz = await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone');
    const today = localDate(new Date(), tz);
    const end = to ?? today, start = from ?? addDays(end, -29);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new BadRequestException({ code: 'period_invalid' });
    if (start > end || (Date.parse(end) - Date.parse(start)) / 86400000 > 365) throw new BadRequestException({ code: 'period_invalid' });
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
    const prevTo = addDays(start, -1), prevFrom = addDays(prevTo, -(days - 1));
    return { from: start, to: end, fromAt: zonedInstant(start, '00:00', tz), toAt: zonedInstant(addDays(end, 1), '00:00', tz), today,
      previous: { from: prevFrom, to: prevTo, fromAt: zonedInstant(prevFrom, '00:00', tz), toAt: zonedInstant(start, '00:00', tz) } };
  }

  async dashboard(u: AuthUser, f: { from?: string; to?: string } = {}) {
    await this.authz.assertAny(u.id, 'bi.read');
    const p = await this.period(u, f.from, f.to);
    const sections: Section[] = [];
    const add = async (perm: string, build: () => Promise<Section>) => { if (await this.can(u, perm)) sections.push(await build()); };
    await add('orders.read', () => this.commerce(u, p)); await add('dispatch.read', () => this.logistics(u, p)); await add('support.read', () => this.support(u, p));
    await add('inventory.read', () => this.inventory(u)); await add('hr.employees.read', () => this.people(u)); await add('accounting.read', () => this.finance(u, p));
    await add('promotions.read', () => this.promotions(u, p)); await add('compliance.read', () => this.compliance(u)); await add('risks.read', () => this.risks(u));
    await add('ia.read', () => this.audit(u)); await add('it.read', () => this.it(u));
    // The same sections over the period just before, for the figures measured over a period (same permissions: only sections already shown).
    const before: Record<string, (q: any) => Promise<Section>> = { commerce: q => this.commerce(u, q), logistics: q => this.logistics(u, q), support: q => this.support(u, q), promotions: q => this.promotions(u, q) };
    for (const s of sections) {
      const build = before[s.key]; if (!build) continue;
      const old = await build(p.previous);
      for (const x of s.metrics) {
        if (!PERIOD_METRICS.has(x.key)) continue;
        const prev = old.metrics.find(o => o.key === x.key)?.value ?? null;
        x.previous = prev; x.change = changeOf(x.unit, x.value, prev);
      }
    }
    return { period: { from: p.from, to: p.to, timezone: await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone'), previous: { from: p.previous.from, to: p.previous.to } }, generatedAt: new Date().toISOString(), sections, note: 'Computed live from the system. A value of null means it cannot be measured (no data), not zero.' };
  }

  /**
   * One value per calendar day (company time) over the period, for charts. Days without activity are honest zeros; money totals are
   * strings with two decimals. A series appears only for readers who may see its section on the dashboard.
   */
  async trend(u: AuthUser, f: { from?: string; to?: string } = {}) {
    await this.authz.assertAny(u.id, 'bi.read');
    const p = await this.period(u, f.from, f.to);
    const tz = await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone');
    const days: string[] = []; for (let d = p.from; d <= p.to; d = addDays(d, 1)) days.push(d);
    // Day boundaries computed in the company's time zone (so a day is a local day, also across clock changes); a row falls in the bucket of its day.
    const edges = [...days, addDays(p.to, 1)].map(d => zonedInstant(d, '00:00', tz).toISOString());
    const bucket = (col: string) => `width_bucket(${col}, $2::timestamptz[])`;
    const series: Record<string, (number | string)[]> = {};
    const fill = (rows: any[], keys: string[], zero: Record<string, number | string>) => {
      for (const k of keys) series[k] = days.map(() => zero[k]);
      for (const r of rows) { const i = Number(r.b) - 1; if (i >= 0 && i < days.length) for (const k of keys) series[k][i] = r[k]; }
    };
    if (await this.can(u, 'orders.read')) {
      const rows = (await this.db.query(`select ${bucket('created_at')} as b, count(*)::int as orders_placed, count(*) filter (where status='completed')::int as orders_completed,
          coalesce(sum(total) filter (where status='completed'),0.00)::text as gmv_completed from orders where company_id=$1 and created_at >= $3 and created_at < $4 group by 1`, [u.companyId, edges, p.fromAt, p.toAt])).rows;
      fill(rows, ['orders_placed', 'orders_completed', 'gmv_completed'], { orders_placed: 0, orders_completed: 0, gmv_completed: '0.00' });
    }
    if (await this.can(u, 'dispatch.read')) {
      const rows = (await this.db.query(`select ${bucket('a.assigned_at')} as b, count(*) filter (where a.status='delivered')::int as deliveries_delivered, count(*) filter (where a.status='failed')::int as deliveries_failed
          from delivery_assignments a join orders o on o.id=a.order_id where o.company_id=$1 and a.assigned_at >= $3 and a.assigned_at < $4 group by 1`, [u.companyId, edges, p.fromAt, p.toAt])).rows;
      fill(rows, ['deliveries_delivered', 'deliveries_failed'], { deliveries_delivered: 0, deliveries_failed: 0 });
    }
    if (await this.can(u, 'support.read')) {
      const rows = (await this.db.query(`select ${bucket('created_at')} as b, count(*)::int as tickets_opened from tickets where company_id=$1 and created_at >= $3 and created_at < $4 group by 1`, [u.companyId, edges, p.fromAt, p.toAt])).rows;
      fill(rows, ['tickets_opened'], { tickets_opened: 0 });
    }
    return { period: { from: p.from, to: p.to, timezone: tz }, days, series };
  }

  /** The dashboard as a spreadsheet: one line per figure, with the previous period and the change. Same permissions as the screen. */
  async dashboardCsv(u: AuthUser, f: { from?: string; to?: string } = {}) {
    const d = await this.dashboard(u, f);
    const rows: (string | number | null)[][] = [['section', 'metric', 'label', 'value', 'unit', 'previous', 'change', 'change_kind', 'period_from', 'period_to', 'previous_from', 'previous_to']];
    for (const s of d.sections) for (const x of s.metrics)
      rows.push([s.key, x.key, x.label, x.value, x.unit, x.previous ?? null, x.change?.value ?? null, x.change?.kind ?? null, d.period.from, d.period.to, 'previous' in x ? d.period.previous.from : null, 'previous' in x ? d.period.previous.to : null]);
    return toCsv(rows);
  }

  async trendCsv(u: AuthUser, f: { from?: string; to?: string } = {}) {
    const tr = await this.trend(u, f); const keys = Object.keys(tr.series);
    return toCsv([['date', ...keys], ...tr.days.map((day, i) => [day, ...keys.map(k => tr.series[k][i])])]);
  }

  /** The same sections, reduced to the figures a director looks at first, for readers who hold bi.exec (which still does not bypass section permissions). */
  async executive(u: AuthUser, f: { from?: string; to?: string } = {}) {
    await this.authz.assert(u.id, 'bi.exec');
    const d = await this.dashboard(u, f);
    const pick: Record<string, string[]> = {
      commerce: ['orders_completed', 'gmv_completed', 'average_order_value', 'cancellation_rate'], logistics: ['delivery_success_rate', 'avg_delivery_minutes'], support: ['tickets_open_now', 'tickets_opened'],
      finance: ['merchant_payable_owed', 'supplier_payable_owed', 'outbox_blocked', 'cash_with_drivers'], compliance: ['obligations_overdue', 'obligations_unverified'], risks: ['risks_high_open'],
      internal_audit: ['findings_open', 'actions_overdue'], it: ['tickets_open', 'tickets_past_resolve_due'], people: ['employees_active'], inventory: ['items_below_minimum'], promotions: ['discount_given'],
    };
    return { ...d, sections: d.sections.map(s => ({ ...s, metrics: s.metrics.filter(x => (pick[s.key] ?? []).includes(x.key)), lists: undefined })).filter(s => s.metrics.length), summaryOnly: true };
  }

  private async commerce(u: AuthUser, p: any): Promise<Section> {
    const q = (sql: string, extra: unknown[] = []) => this.db.query(sql, [u.companyId, p.fromAt, p.toAt, ...extra]);
    const r = (await q(`select count(*)::int as placed,
        count(*) filter (where status='completed')::int as completed, count(*) filter (where status in ('cancelled','rejected'))::int as cancelled,
        coalesce(sum(total) filter (where status='completed'),0.00)::text as gmv, coalesce(sum(discount_total) filter (where status='completed'),0.00)::text as discounts
      from orders where company_id=$1 and created_at >= $2 and created_at < $3`)).rows[0];
    const completedCents = toCents(r.gmv);
    const top = (await q(`select m.id, m.name, count(*)::int as orders, sum(o.total)::text as gmv from orders o join merchants m on m.id=o.merchant_id where o.company_id=$1 and o.created_at >= $2 and o.created_at < $3 and o.status='completed' group by m.id order by sum(o.total) desc limit 5`)).rows;
    const newCust = (await q(`select count(*)::int as n from users where company_id=$1 and user_type='customer' and created_at >= $2 and created_at < $3`)).rows[0].n;
    // Where orders were delivered to (the wilaya written in the delivery address). Orders are not linked to the company's own branches.
    const byWilaya = (await q(`select coalesce(nullif(trim(delivery_address->>'wilaya'),''),'?') as wilaya, count(*)::int as orders, count(*) filter (where status='completed')::int as completed,
        coalesce(sum(total) filter (where status='completed'),0.00)::text as gmv from orders where company_id=$1 and created_at >= $2 and created_at < $3
        group by 1 order by count(*) desc, 1 limit 60`)).rows;
    return { key: 'commerce', title: 'Orders', metrics: [
      m('orders_placed', 'Orders placed', r.placed, 'count', 'Orders created in the period, any status.'),
      m('orders_completed', 'Orders completed', r.completed, 'count', 'Orders created in the period that reached the completed status.'),
      m('gmv_completed', 'Value of completed orders', r.gmv, 'DZD', 'Sum of the total paid by customers on completed orders created in the period (after discounts, including delivery fee and tax).'),
      m('average_order_value', 'Average completed order', r.completed ? fromCents(Math.round(completedCents / r.completed)) : null, 'DZD', 'Value of completed orders divided by their number.'),
      m('cancellation_rate', 'Cancelled or rejected share', pct(r.cancelled, r.placed), 'percent', 'Cancelled or rejected orders divided by orders placed in the period.'),
      m('discounts_given', 'Discounts on completed orders', r.discounts, 'DZD', 'Coupon discounts on completed orders created in the period.'),
      m('new_customers', 'New customers', newCust, 'count', 'Customer accounts created in the period.'),
    ], lists: { top_merchants: top, by_wilaya: byWilaya } };
  }

  private async logistics(u: AuthUser, p: any): Promise<Section> {
    const r = (await this.db.query(`select count(*) filter (where a.status='delivered')::int as delivered, count(*) filter (where a.status='failed')::int as failed,
        round(avg(extract(epoch from (a.completed_at - a.assigned_at))/60) filter (where a.status='delivered' and a.completed_at is not null))::int as avg_min
      from delivery_assignments a join orders o on o.id=a.order_id where o.company_id=$1 and a.assigned_at >= $2 and a.assigned_at < $3`, [u.companyId, p.fromAt, p.toAt])).rows[0];
    const drivers = (await this.db.query(`select count(*)::int as n from drivers d join users x on x.id=d.user_id where x.company_id=$1 and d.availability='available'`, [u.companyId]).catch(() => ({ rows: [{ n: null }] }))).rows[0].n;
    return { key: 'logistics', title: 'Delivery', metrics: [
      m('deliveries_delivered', 'Deliveries completed', r.delivered, 'count', 'Delivery assignments created in the period that ended delivered.'),
      m('deliveries_failed', 'Deliveries failed', r.failed, 'count', 'Delivery assignments created in the period that ended failed.'),
      m('delivery_success_rate', 'Delivery success rate', pct(r.delivered, r.delivered + r.failed), 'percent', 'Delivered divided by delivered plus failed (assignments still in progress or declined are not counted).'),
      m('avg_delivery_minutes', 'Average assignment-to-delivery time', r.avg_min, 'minutes', 'Minutes from the assignment being created to its completion, for delivered assignments only. Not measured from the order time.'),
      m('drivers_available_now', 'Drivers available now', drivers, 'count', 'Drivers whose availability is set to available at this moment.'),
    ] };
  }

  private async support(u: AuthUser, p: any): Promise<Section> {
    const r = (await this.db.query(`select count(*) filter (where created_at >= $2 and created_at < $3)::int as opened, count(*) filter (where status not in ('resolved','closed'))::int as open_now,
        count(*) filter (where status='escalated')::int as escalated from tickets where company_id=$1`, [u.companyId, p.fromAt, p.toAt])).rows[0];
    return { key: 'support', title: 'Customer support', metrics: [
      m('tickets_opened', 'Tickets opened', r.opened, 'count', 'Support tickets created in the period.'),
      m('tickets_open_now', 'Tickets open now', r.open_now, 'count', 'Tickets not yet resolved or closed, as of now.'),
      m('tickets_escalated_now', 'Escalated now', r.escalated, 'count', 'Tickets currently in the escalated status.'),
    ] };
  }

  private async inventory(u: AuthUser): Promise<Section> {
    const r = (await this.db.query(`select count(*)::int as n from (select il.warehouse_id, il.item_id from item_levels il join warehouses w on w.id=il.warehouse_id
        left join stock_lots s on s.warehouse_id=il.warehouse_id and s.item_id=il.item_id where w.company_id=$1 and il.min_qty > 0 group by il.warehouse_id, il.item_id, il.min_qty having coalesce(sum(s.qty),0) < il.min_qty) x`, [u.companyId])).rows[0];
    const exp = (await this.db.query(`select count(*)::int as n from stock_lots s join warehouses w on w.id=s.warehouse_id where w.company_id=$1 and s.qty > 0 and s.expires_on is not null and s.expires_on < current_date`, [u.companyId])).rows[0];
    return { key: 'inventory', title: 'Stock', metrics: [
      m('items_below_minimum', 'Item-warehouse pairs below minimum', r.n, 'count', 'Pairs where a minimum is set (above zero) and the quantity on hand is under it.'),
      m('expired_lots_with_stock', 'Expired lots still holding stock', exp.n, 'count', 'Stock lots past their expiry date that still have quantity (these cannot be issued).'),
    ] };
  }

  private async people(u: AuthUser): Promise<Section> {
    const r = (await this.db.query(`select count(*) filter (where status='active')::int as active, count(*) filter (where status='onboarding')::int as onboarding from employees where company_id=$1`, [u.companyId])).rows[0];
    return { key: 'people', title: 'People', metrics: [m('employees_active', 'Active employees', r.active, 'count', 'Employee records with the active status.'), m('employees_onboarding', 'Onboarding', r.onboarding, 'count', 'Employee records still in onboarding.')] };
  }

  private async finance(u: AuthUser, p: any): Promise<Section> {
    const bal = async (key: string, creditPositive: boolean) => {
      const a = (await this.db.query('select account_id from posting_mappings where company_id=$1 and key=$2', [u.companyId, key])).rows[0];
      if (!a) return null;               // the accountant has not mapped it: we cannot know, so we do not say 0
      const c = await this.journal.balanceCents(this.db, a.account_id);
      return fromCents(creditPositive ? -c : c);
    };
    const ob = (await this.db.query(`select count(*) filter (where status='pending')::int as pending, count(*) filter (where status='blocked')::int as blocked from finance_outbox where company_id=$1`, [u.companyId])).rows[0];
    const ap = (await this.db.query(`select coalesce(sum(total),0.00)::text as t, count(*)::int as n from supplier_invoices where company_id=$1 and status='approved'`, [u.companyId])).rows[0];
    void p;
    return { key: 'finance', title: 'Finance (from the ledger)', metrics: [
      m('merchant_payable_owed', 'Owed to merchants', await bal('merchant_payable', true), 'DZD', 'Credit balance of the account mapped to merchant payable, from posted entries. null if the account is not mapped yet.'),
      m('supplier_payable_owed', 'Owed to suppliers', await bal('supplier_payable', true), 'DZD', 'Credit balance of the account mapped to supplier payable, from posted entries. null if not mapped yet.'),
      m('cash_with_drivers', 'Cash held by drivers', await bal('cash_with_drivers', false), 'DZD', 'Debit balance of the account mapped to cash with drivers (cash collected, not yet handed over), from posted entries. null if not mapped yet.'),
      m('outbox_pending', 'Accounting events waiting', ob.pending, 'count', 'Business events (orders, payroll, receipts) not yet posted to the ledger. Figures above exclude them until they are posted.'),
      m('outbox_blocked', 'Accounting events blocked', ob.blocked, 'count', 'Events that could not be posted (missing account mapping or rule). Each has a reason on the finance screen.'),
      m('supplier_invoices_awaiting_payment', 'Approved supplier invoices unpaid', ap.t, 'DZD', 'Total of supplier invoices approved but not yet paid.'),
    ] };
  }

  private async promotions(u: AuthUser, p: any): Promise<Section> {
    const r = (await this.db.query(`select count(*)::int as n, coalesce(sum(r.discount),0.00)::text as d from promotion_redemptions r join promotions x on x.id=r.promotion_id where x.company_id=$1 and r.created_at >= $2 and r.created_at < $3 and not exists (select 1 from promotion_redemption_releases z where z.redemption_id=r.id)`, [u.companyId, p.fromAt, p.toAt])).rows[0];
    const pts = (await this.db.query(`select coalesce(sum(points) filter (where kind='earn'),0)::int as earned, coalesce(-sum(points) filter (where kind='redeem'),0)::int as redeemed from loyalty_ledger where company_id=$1 and created_at >= $2 and created_at < $3`, [u.companyId, p.fromAt, p.toAt])).rows[0];
    return { key: 'promotions', title: 'Coupons and loyalty', metrics: [
      m('coupons_used', 'Coupon uses', r.n, 'count', 'Coupons and vouchers applied to orders in the period. Orders later cancelled or refused are not counted: their coupon was given back.'),
      m('discount_given', 'Discount given', r.d, 'DZD', 'Sum of discounts on those uses.'),
      m('points_earned', 'Points earned', pts.earned, 'points', 'Loyalty points awarded in the period.'),
      m('points_redeemed', 'Points redeemed', pts.redeemed, 'points', 'Loyalty points exchanged for vouchers in the period.'),
    ] };
  }

  private async compliance(u: AuthUser): Promise<Section> {
    const r = (await this.db.query(`select count(*) filter (where status='active' and next_due_on < current_date)::int as overdue, count(*) filter (where status='draft')::int as unverified, count(*) filter (where status='active')::int as active from compliance_obligations where company_id=$1`, [u.companyId])).rows[0];
    return { key: 'compliance', title: 'Legal obligations', metrics: [
      m('obligations_active', 'Verified obligations tracked', r.active, 'count', 'Obligations a legal reviewer has verified and activated.'),
      m('obligations_overdue', 'Overdue', r.overdue, 'count', 'Verified obligations whose due date has passed with no filing recorded.'),
      m('obligations_unverified', 'Unverified drafts', r.unverified, 'count', 'Obligations (including imported examples) nobody has verified against an official text: they are NOT yet counted as requirements.'),
    ] };
  }

  private async risks(u: AuthUser): Promise<Section> {
    const high = await this.settings.getValue<number>(this.db, u.companyId, 'risk.high_score');
    const r = (await this.db.query(`select count(*) filter (where status='open')::int as open, count(*) filter (where status='open' and score >= $2)::int as high, count(*) filter (where status='accepted')::int as accepted from risks where company_id=$1`, [u.companyId, high])).rows[0];
    const t = (await this.db.query(`select count(*)::int as n from risk_treatments t join risks r on r.id=t.risk_id where r.company_id=$1 and t.status='open' and t.due_on < current_date and r.status <> 'closed'`, [u.companyId])).rows[0];
    return { key: 'risks', title: 'Risks', metrics: [
      m('risks_open', 'Open risks', r.open, 'count', 'Risks in the open status.'), m('risks_high_open', 'High open risks', r.high, 'count', `Open risks with score (likelihood x impact) at or above ${high}, the threshold set in settings.`),
      m('risks_accepted', 'Accepted risks', r.accepted, 'count', 'Risks formally accepted by an approver.'), m('risk_treatments_overdue', 'Overdue treatments', t.n, 'count', 'Open treatment actions past their due date.'),
    ] };
  }

  private async audit(u: AuthUser): Promise<Section> {
    const r = (await this.db.query(`select count(*) filter (where f.status='open')::int as open, count(*) filter (where f.status='open' and f.severity in ('high','critical'))::int as open_high from ia_findings f join ia_engagements e on e.id=f.engagement_id where e.company_id=$1`, [u.companyId])).rows[0];
    const a = (await this.db.query(`select count(*)::int as n from ia_actions a join ia_findings f on f.id=a.finding_id join ia_engagements e on e.id=f.engagement_id where e.company_id=$1 and f.status='open' and a.status in ('open','reopened') and a.due_on < current_date`, [u.companyId])).rows[0];
    return { key: 'internal_audit', title: 'Internal audit', metrics: [m('findings_open', 'Open findings', r.open, 'count', 'Audit findings not yet closed or accepted.'), m('findings_open_high', 'Open high or critical', r.open_high, 'count', 'Open findings rated high or critical.'), m('actions_overdue', 'Overdue corrective actions', a.n, 'count', 'Corrective actions past due on findings that are still open.')] };
  }

  private async it(u: AuthUser): Promise<Section> {
    const r = (await this.db.query(`select count(*) filter (where status not in ('closed','cancelled','resolved'))::int as open, count(*) filter (where status not in ('closed','cancelled','resolved') and resolve_due is not null and resolve_due < now())::int as past, count(*) filter (where resolve_due is null and status not in ('closed','cancelled'))::int as no_target from it_tickets where company_id=$1`, [u.companyId])).rows[0];
    return { key: 'it', title: 'IT service', metrics: [m('tickets_open', 'Open IT tickets', r.open, 'count', 'IT tickets not yet resolved, closed or cancelled.'), m('tickets_past_resolve_due', 'Past resolve deadline', r.past, 'count', 'Open IT tickets whose resolve deadline passed. Tickets with no service target have no deadline and are counted in the next figure.'), m('tickets_without_target', 'Without a service target', r.no_target, 'count', 'Open or resolved tickets created while no target existed for their priority.')] };
  }
}
