import { Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { addDays, localDate, zonedInstant } from '../../common/zoned';
import { t } from '../../i18n/i18n';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { MerchantsService } from '../merchants/merchants.service';
import { SettingsService } from '../settings/settings.service';
import { EVIDENCE as E, Factor, healthScore, pctChange, peakHour, round1, runoutDays, scale, weeklyForecast } from './analytics';

export type CardKind = 'alert' | 'suggestion' | 'report' | 'note';
export type Tone = 'high' | 'medium' | 'info' | 'good';
export interface Card { code: string; kind: CardKind; category: string; tone: Tone; params: Record<string, string | number>; action?: string }
export interface RenderedCard extends Card { text: string }

const num = (n: number) => Math.round(n).toLocaleString('en-US');
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
const DAY = 86400000;

/**
 * Smart insights: alerts, suggestions and live reports computed from the company's own data, plus a health score.
 * It is analysis, not guessing: every card says what it is based on, appears only when there is enough data behind it
 * (see EVIDENCE in analytics.ts), never invents an uplift or a percentage, and shows only what the reader's permissions allow.
 * The text of each card is a fixed, translated template filled with the computed numbers.
 */
@Injectable()
export class InsightsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly settings: SettingsService, private readonly merchants: MerchantsService) {}

  private async can(u: AuthUser, perm: string) { return this.authz.has(await this.authz.scopeFor(u.id, perm)); }

  private async windows(companyId: string, now: Date) {
    const tz = await this.settings.getValue<string>(this.db, companyId, 'company.timezone');
    const end = zonedInstant(addDays(localDate(now, tz), 1), '00:00', tz);      // the end of today, company time
    const at = (days: number) => new Date(end.getTime() - days * DAY);
    return { tz, end, d7: at(7), d14: at(14), d28: at(28), d30: at(30), now };
  }

  private render(cards: Card[], lang: string): RenderedCard[] {
    const order: Record<Tone, number> = { high: 0, medium: 1, info: 2, good: 3 };
    return cards.sort((a, b) => order[a.tone] - order[b.tone]).map(c => ({ ...c, text: t(`insight.${c.code}`, lang, c.params) }));
  }

  // ===================================================== company (back office)
  async forCompany(u: AuthUser, now = new Date()) {
    const w = await this.windows(u.companyId, now); const cards: Card[] = []; const factors: Factor[] = [];
    const co = u.companyId; const q = (sql: string, p: unknown[] = []) => this.db.query(sql, [co, ...p]);

    if (await this.can(u, 'orders.read')) {
      const r = (await q(`select count(*) filter (where created_at >= $2)::int as n7, count(*) filter (where created_at < $2)::int as nprev,
          coalesce(sum(total) filter (where status='completed' and created_at >= $2),0)::float8 as g7, coalesce(sum(total) filter (where status='completed' and created_at < $2),0)::float8 as gprev,
          count(*) filter (where status in ('cancelled','rejected') and created_at >= $2)::int as c7,
          count(*) filter (where status in ('cancelled','rejected') and created_at < $2)::int as cprev
        from orders where company_id=$1 and created_at >= $3 and created_at < $4`, [w.d7, w.d14, w.end])).rows[0];
      const r28 = (await q(`select count(*)::int as n, count(*) filter (where status in ('cancelled','rejected'))::int as c from orders where company_id=$1 and created_at >= $2 and created_at < $3`, [w.d28, w.end])).rows[0];
      this.salesCards(cards, r.g7, r.gprev, r.nprev, 'orders');
      await this.forecastAndHour(cards, w, co, null);
      const base = await this.baselineRate(co, null, w);
      this.jumpCard(cards, r.n7, r.c7, base, 'orders');
      if (r28.n >= E.minOrdersForRate) factors.push({ key: 'completion', value: 100 - (r28.c / r28.n) * 100, weight: 3 });
      const refusals = (await q(`select m.name, count(*)::int as n, count(*) filter (where o.status in ('cancelled','rejected'))::int as c from orders o join merchants m on m.id=o.merchant_id
          where o.company_id=$1 and o.created_at >= $2 and o.created_at < $3 group by m.id, m.name having count(*) >= ${E.minOrdersForRate}`, [w.d28, w.end])).rows
        .map((x: any) => ({ ...x, rate: (x.c / x.n) * 100 })).filter((x: any) => x.rate >= E.merchantRefusalPct).sort((a: any, b: any) => b.rate - a.rate)[0];
      if (refusals) cards.push({ code: 'merchant_refusals', kind: 'note', category: 'orders', tone: 'medium', params: { name: refusals.name, rate: round1(refusals.rate), n: refusals.n }, action: 'merchants' });
      const conc = (await q(`select m.name, sum(o.total)::float8 as v from orders o join merchants m on m.id=o.merchant_id where o.company_id=$1 and o.status='completed' and o.created_at >= $2 and o.created_at < $3 group by m.id, m.name order by v desc`, [w.d28, w.end])).rows;
      const totalV = conc.reduce((a: number, x: any) => a + x.v, 0);
      if (conc.length >= 2 && totalV > 0 && (conc[0].v / totalV) * 100 > E.concentrationShare) cards.push({ code: 'concentration', kind: 'note', category: 'orders', tone: 'info', params: { name: conc[0].name, share: Math.round((conc[0].v / totalV) * 100) }, action: 'merchants' });
    }

    if (await this.can(u, 'dispatch.read')) {
      const waiting = (await q(`select count(*)::int as n from orders o where o.company_id=$1 and o.status='ready'
          and coalesce((select max(e.created_at) from order_events e where e.order_id=o.id and e.to_status='ready'), o.created_at) < $2
          and not exists (select 1 from delivery_assignments a where a.order_id=o.id and a.status in ('assigned','accepted','picked_up'))`, [new Date(w.now.getTime() - E.waitingDriverMinutes * 60000)])).rows[0].n;
      if (waiting > 0) cards.push({ code: 'orders_waiting_driver', kind: 'alert', category: 'delivery', tone: 'high', params: { n: waiting, minutes: E.waitingDriverMinutes }, action: 'dispatch' });
      const open = (await q(`select count(*)::int as n from orders where company_id=$1 and status in ('accepted','preparing','ready')`)).rows[0].n;
      const free = (await q(`select count(*)::int as n from drivers d join users x on x.id=d.user_id where x.company_id=$1 and d.availability='available' and d.status='approved'`).catch(() => ({ rows: [{ n: null }] }))).rows[0].n;
      if (open > 0 && free === 0) cards.push({ code: 'no_driver', kind: 'alert', category: 'delivery', tone: 'high', params: { n: open }, action: 'drivers' });
      const dv = (await q(`select count(*) filter (where a.status='delivered')::int as ok, count(*) filter (where a.status='failed')::int as bad from delivery_assignments a join orders o on o.id=a.order_id where o.company_id=$1 and a.assigned_at >= $2 and a.assigned_at < $3`, [w.d28, w.end])).rows[0];
      if (dv.ok + dv.bad >= E.minOrdersForRate) factors.push({ key: 'delivery', value: (dv.ok / (dv.ok + dv.bad)) * 100, weight: 3 });
    }

    if (await this.can(u, 'support.read')) {
      const n = (await q(`select count(*)::int as n from tickets where company_id=$1 and status not in ('resolved','closed') and created_at < $2`, [new Date(w.now.getTime() - E.supportOverdueHours * 3600000)])).rows[0].n;
      if (n > 0) cards.push({ code: 'support_overdue', kind: 'alert', category: 'support', tone: n >= 5 ? 'high' : 'medium', params: { n, hours: E.supportOverdueHours }, action: 'support' });
      factors.push({ key: 'support', value: scale(n, 0, 10), weight: 1 });
    }

    if (await this.can(u, 'inventory.read')) {
      const low = (await q(`select count(*)::int as n from (select il.warehouse_id, il.item_id from item_levels il join warehouses wh on wh.id=il.warehouse_id left join stock_lots s on s.warehouse_id=il.warehouse_id and s.item_id=il.item_id
          where wh.company_id=$1 and il.min_qty > 0 group by il.warehouse_id, il.item_id, il.min_qty having coalesce(sum(s.qty),0) < il.min_qty) x`)).rows[0].n;
      if (low > 0) cards.push({ code: 'stock_below_min', kind: 'alert', category: 'stock', tone: 'medium', params: { n: low }, action: 'inventory' });
      const exp = (await q(`select count(*)::int as n from stock_lots s join warehouses wh on wh.id=s.warehouse_id where wh.company_id=$1 and s.qty > 0 and s.expires_on is not null and s.expires_on < current_date`)).rows[0].n;
      if (exp > 0) cards.push({ code: 'stock_expired', kind: 'alert', category: 'stock', tone: 'high', params: { n: exp }, action: 'inventory' });
    }

    let back = 0; let backMeasured = false;
    if (await this.can(u, 'accounting.read')) {
      const n = (await q(`select count(*)::int as n from finance_outbox where company_id=$1 and status='blocked'`)).rows[0].n; backMeasured = true; back += n;
      if (n > 0) cards.push({ code: 'accounting_blocked', kind: 'alert', category: 'finance', tone: 'medium', params: { n }, action: 'accounting' });
    }
    if (await this.can(u, 'workflow.read')) {
      const n = (await q(`select count(*)::int as n from scheduled_jobs where company_id=$1 and enabled and consecutive_failures > 0`)).rows[0].n; backMeasured = true; back += n;
      if (n > 0) cards.push({ code: 'jobs_failing', kind: 'alert', category: 'system', tone: 'medium', params: { n }, action: 'scheduler' });
    }
    if (await this.can(u, 'approvals.read')) {
      const n = (await q(`select count(*)::int as n from approval_requests where company_id=$1 and status='pending' and created_at < $2`, [new Date(w.now.getTime() - E.approvalWaitingDays * DAY)])).rows[0].n; backMeasured = true; back += n;
      if (n > 0) cards.push({ code: 'approvals_waiting', kind: 'alert', category: 'system', tone: 'medium', params: { n, days: E.approvalWaitingDays }, action: 'approvals' });
    }
    if (backMeasured) factors.push({ key: 'back_office', value: scale(back, 0, 8), weight: 1 });
    if (await this.can(u, 'merchants.read')) {
      const n = (await q(`select count(*)::int as n from merchants where company_id=$1 and status='pending'`)).rows[0].n;
      if (n > 0) cards.push({ code: 'merchants_pending', kind: 'suggestion', category: 'merchants', tone: 'info', params: { n }, action: 'merchants' });
    }
    if (await this.can(u, 'drivers.read')) {
      const n = (await q(`select count(*)::int as n from drivers d join users x on x.id=d.user_id where x.company_id=$1 and d.status='pending'`)).rows[0].n;
      if (n > 0) cards.push({ code: 'drivers_pending', kind: 'suggestion', category: 'delivery', tone: 'info', params: { n }, action: 'drivers' });
    }

    const hs = healthScore(factors, ['completion', 'delivery']);
    return { scope: 'company' as const, generatedAt: now.toISOString(), score: hs.score, band: hs.band, factors: hs.factors, cards, basedOn: { orders: '7 and 28 days', timezone: w.tz } };
  }

  // ===================================================== merchant (own shop only)
  async forMerchant(u: AuthUser, now = new Date()) {
    const c = await this.merchants.context(u, { approved: false });
    if (c.status !== 'approved') return { scope: 'merchant' as const, generatedAt: now.toISOString(), score: null, band: null, factors: [], cards: [] as Card[], basedOn: {} };
    const w = await this.windows(u.companyId, now); const cards: Card[] = []; const factors: Factor[] = []; const mid = c.merchantId;
    const q = (sql: string, p: unknown[] = []) => this.db.query(sql, [mid, ...p]);

    const r = (await q(`select count(*) filter (where created_at >= $2)::int as n7, count(*) filter (where created_at < $2)::int as nprev,
        coalesce(sum(total) filter (where status='completed' and created_at >= $2),0)::float8 as g7, coalesce(sum(total) filter (where status='completed' and created_at < $2),0)::float8 as gprev,
        count(*) filter (where status in ('cancelled','rejected') and created_at >= $2)::int as c7
      from orders where merchant_id=$1 and created_at >= $3 and created_at < $4`, [w.d7, w.d14, w.end])).rows[0];
    this.salesCards(cards, r.g7, r.gprev, r.nprev, 'orders');
    await this.forecastAndHour(cards, w, null, mid);
    const base = await this.baselineRate(null, mid, w);
    this.jumpCard(cards, r.n7, r.c7, base, 'orders');
    const r28 = (await q(`select count(*)::int as n, count(*) filter (where status in ('cancelled','rejected'))::int as c from orders where merchant_id=$1 and created_at >= $2 and created_at < $3`, [w.d28, w.end])).rows[0];
    if (r28.n >= E.minOrdersForRate) factors.push({ key: 'acceptance', value: 100 - (r28.c / r28.n) * 100, weight: 3 });

    const wait = (await q(`select count(*)::int as n from orders where merchant_id=$1 and status='pending' and created_at < $2`, [new Date(w.now.getTime() - E.waitingOrderMinutes * 60000)])).rows[0].n;
    if (wait > 0) cards.push({ code: 'm_waiting', kind: 'alert', category: 'orders', tone: 'high', params: { n: wait, minutes: E.waitingOrderMinutes }, action: 'orders' });
    const acc = (await q(`select count(*)::int as n, avg(extract(epoch from (e.created_at - o.created_at))/60)::float8 as mins from orders o join order_events e on e.order_id=o.id and e.to_status='accepted'
        where o.merchant_id=$1 and o.created_at >= $2 and o.created_at < $3`, [w.d28, w.end])).rows[0];
    if (acc.n >= 5 && acc.mins !== null) {
      factors.push({ key: 'speed', value: scale(acc.mins, 5, 30), weight: 2 });
      if (acc.mins >= E.slowAcceptMinutes) cards.push({ code: 'm_slow_accept', kind: 'note', category: 'orders', tone: 'medium', params: { minutes: Math.round(acc.mins) }, action: 'orders' });
    }

    // products: best seller, running low, no sale
    const sold = (await q(`select p.id, p.name, sum(i.qty)::int as units from order_items i join orders o on o.id=i.order_id join products p on p.id=i.product_id
        where o.merchant_id=$1 and o.status <> 'cancelled' and o.status <> 'rejected' and o.created_at >= $2 and o.created_at < $3 group by p.id, p.name order by units desc`, [w.d7, w.end])).rows;
    const totalUnits = sold.reduce((a: number, x: any) => a + x.units, 0);
    if (sold.length >= 2 && totalUnits >= 10) cards.push({ code: 'm_top_product', kind: 'suggestion', category: 'products', tone: 'info', params: { name: sold[0].name, units: sold[0].units, share: Math.round((sold[0].units / totalUnits) * 100) }, action: 'products' });
    const pace = new Map<string, number>((await q(`select i.product_id as id, sum(i.qty)::int as units from order_items i join orders o on o.id=i.order_id where o.merchant_id=$1 and o.status not in ('cancelled','rejected') and o.created_at >= $2 and o.created_at < $3 group by i.product_id`, [new Date(w.end.getTime() - 14 * DAY), w.end])).rows.map((x: any) => [x.id, x.units]));
    const tracked = (await q(`select id, name, stock_qty from products where merchant_id=$1 and active and track_stock order by name`)).rows;
    const low = tracked.map((p: any) => ({ ...p, days: runoutDays(p.stock_qty, pace.get(p.id) ?? 0, 14) }))
      .filter((p: any) => p.stock_qty <= E.lowStockUnits || (p.days !== null && p.days < E.runoutDaysWarning)).sort((a: any, b: any) => a.stock_qty - b.stock_qty);
    if (low.length) cards.push({ code: 'm_stock_low', kind: 'alert', category: 'products', tone: low.some((p: any) => p.stock_qty === 0) ? 'high' : 'medium', params: { n: low.length, list: low.slice(0, 3).map((p: any) => `${p.name} (${p.stock_qty})`).join('، ') }, action: 'products' });
    if (tracked.length >= 3) factors.push({ key: 'stock', value: 100 - (low.length / tracked.length) * 100, weight: 2 });
    const all30 = (await q(`select count(*)::int as n from orders where merchant_id=$1 and created_at >= $2 and created_at < $3`, [w.d30, w.end])).rows[0].n;
    if (all30 >= 20) {
      const dead = (await q(`select p.name from products p where p.merchant_id=$1 and p.active and p.created_at < $2 and not exists (select 1 from order_items i join orders o on o.id=i.order_id where i.product_id=p.id and o.created_at >= $2) order by p.name`, [w.d30])).rows;
      if (dead.length) cards.push({ code: 'm_dead_stock', kind: 'suggestion', category: 'products', tone: 'info', params: { n: dead.length, list: dead.slice(0, 3).map((x: any) => x.name).join('، ') }, action: 'products' });
    }
    const rv = (await q(`select count(*)::int as n, avg(r.rating)::float8 as avg from order_reviews r join orders o on o.id=r.order_id where o.merchant_id=$1 and o.created_at >= $2`, [new Date(w.end.getTime() - 90 * DAY)])).rows[0];
    if (rv.n >= E.minReviewsForRating) {
      factors.push({ key: 'rating', value: (rv.avg / 5) * 100, weight: 2 });
      cards.push({ code: rv.avg < E.ratingLow ? 'm_rating_low' : 'm_rating', kind: rv.avg < E.ratingLow ? 'alert' : 'report', category: 'reviews', tone: rv.avg < E.ratingLow ? 'medium' : 'good', params: { avg: round1(rv.avg), n: rv.n } });
    }
    const hs = healthScore(factors, ['acceptance', 'speed', 'rating']);
    return { scope: 'merchant' as const, generatedAt: now.toISOString(), score: hs.score, band: hs.band, factors: hs.factors, cards, basedOn: { orders: '7 and 28 days, reviews 90 days', timezone: w.tz } };
  }

  // ===================================================== shared pieces
  private salesCards(cards: Card[], g7: number, gprev: number, nprev: number, category: string) {
    if (nprev < E.minOrdersForComparison) return;
    const pct = pctChange(g7, gprev); if (pct === null) return;
    const params = { pct: Math.abs(pct), cur: num(g7), prev: num(gprev) };
    if (Math.abs(pct) < 1) cards.push({ code: 'sales_flat', kind: 'report', category, tone: 'info', params: { cur: num(g7) } });
    else cards.push({ code: pct > 0 ? 'sales_up' : 'sales_down', kind: 'report', category, tone: pct > 0 ? 'good' : 'medium', params });
  }

  private async forecastAndHour(cards: Card[], w: { tz: string; end: Date; d28: Date }, companyId: string | null, merchantId: string | null) {
    const where = merchantId ? 'o.merchant_id=$1' : 'o.company_id=$1'; const id = merchantId ?? companyId;
    const weeks = (await this.db.query(`select floor(extract(epoch from ($3::timestamptz - o.created_at))/604800)::int as wk, sum(o.total)::float8 as v from orders o where ${where} and o.status='completed' and o.created_at >= $2 and o.created_at < $3 group by wk`, [id, w.d28, w.end])).rows;
    const byWeek = [0, 1, 2, 3].map(i => weeks.find((x: any) => x.wk === i)?.v ?? 0);
    const f = weeklyForecast(byWeek);
    if (f) cards.push({ code: 'forecast_next_week', kind: 'report', category: 'orders', tone: 'info', params: { expected: num(f.expected), low: num(f.low), high: num(f.high), weeks: f.weeksUsed } });
    const hours = (await this.db.query(`select extract(hour from (o.created_at at time zone $4))::int as h, count(*)::int as n from orders o where ${where} and o.status not in ('cancelled','rejected') and o.created_at >= $2 and o.created_at < $3 group by h`, [id, w.d28, w.end, w.tz])).rows;
    const per = Array.from({ length: 24 }, (_, h) => hours.find((x: any) => x.h === h)?.n ?? 0);
    const p = peakHour(per);
    if (p) cards.push({ code: 'best_hour', kind: 'report', category: 'orders', tone: 'info', params: { from: hh(p.hour), to: hh((p.hour + 1) % 24), share: p.sharePct } });
  }

  private async baselineRate(companyId: string | null, merchantId: string | null, w: { d28: Date; d7: Date }) {
    const where = merchantId ? 'merchant_id=$1' : 'company_id=$1';
    const r = (await this.db.query(`select count(*)::int as n, count(*) filter (where status in ('cancelled','rejected'))::int as c from orders where ${where} and created_at >= $2 and created_at < $3`, [merchantId ?? companyId, w.d28, w.d7])).rows[0];
    return r.n >= E.minOrdersForRate ? (r.c / r.n) * 100 : null;
  }

  private jumpCard(cards: Card[], n7: number, c7: number, base: number | null, category: string) {
    if (base === null || n7 < E.minOrdersForRate) return;
    const rate = (c7 / n7) * 100;
    if (rate >= base + E.rateJumpPoints) cards.push({ code: 'cancel_jump', kind: 'alert', category, tone: 'high', params: { rate: round1(rate), base: round1(base) }, action: 'orders' });
  }

  /** What the screen and the language model receive: the same cards, in the reader's language. */
  present(data: { scope: string; generatedAt: string; score: number | null; band: string | null; factors: Factor[]; cards: Card[]; basedOn: object }, lang: string) {
    return { ...data, cards: this.render(data.cards, lang), engine: 'rules+statistics' as const };
  }
}
