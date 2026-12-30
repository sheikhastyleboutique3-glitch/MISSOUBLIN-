import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { changeOf } from '../src/modules/bi/bi.service';
import { addDays } from '../src/common/zoned';

// All amounts, prices and thresholds are fixtures. Expected dashboard numbers are worked out by hand in the comments.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: e, password: pw })).body.accessToken as string;
const F = '/v1/admin/finance', B = '/v1/admin/bi', S = '/v1/shop';
const A: Record<string, string> = {}; const U: Record<string, { id: string; tok: string }> = {};
let ceo: string, seq = 0, m1: { id: string; tok: string; product: string }, driver: { tok: string };
const C: Record<string, { tok: string; addressId: string }> = {};
const decide = (tok: string, id: string) => as(tok).post(`/v1/approvals/${id}/decision`, { decision: 'approved', comment: 'ok' });
const sec = (d: any, key: string) => d.sections.find((s: any) => s.key === key);
const val = (d: any, s: string, k: string) => sec(d, s).metrics.find((x: any) => x.key === k).value;
const iso = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
const dash = async (tok = U.exec.tok, q = '') => (await as(tok).get(`${B}/dashboard${q}`)).body;

async function customer(key: string) {
  const phone = `0557${String(++seq).padStart(6, '0')}`;
  await http().post('/v1/shop/register').send({ phone, fullName: `Customer ${key}`, password: 'secret-pass' });
  await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0] });
  const tok = await login(phone, 'secret-pass'); C[key] = { tok, addressId: (await as(tok).post('/v1/shop/addresses', { label: 'H', wilaya: 'Alger', commune: 'X', street: 's' })).body.id };
}
const order = async (who: string, coupon?: string) => { await as(C[who].tok).put(`${S}/cart/items`, { productId: m1.product, qty: 2 }); return as(C[who].tok).post(`${S}/orders`, { addressId: C[who].addressId, paymentMethod: 'cod', ...(coupon ? { couponCode: coupon } : {}) }, { 'Idempotency-Key': `bi-${++seq}-${Date.now()}` }); };
async function deliver(id: string) {
  for (const to of ['accepted', 'preparing', 'ready']) await as(m1.tok).post(`/v1/merchant/orders/${id}/transition`, { to });
  const a = await as(ceo).post(`/v1/admin/dispatch/orders/${id}/assign`, {}); await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/accept`);
  const tn = (await t.db.query('select tracking_no from parcels where order_id=$1', [id])).rows[0].tracking_no; await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/pickup`, { trackingNo: tn });
  await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/deliver`, { code: (await t.db.query('select delivery_code from orders where id=$1', [id])).rows[0].delivery_code });
}

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  const mk = async (n: string, roles: string[], extra: string[] = []) => { const id = await seedUser(t.db, t.boot, `${n}@test.dz`); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']);
    for (const p of extra) await t.db.query('insert into role_permissions(role_id, permission_code) values ($1,$2) on conflict do nothing', [t.boot.roleIds[roles[0]], p]); U[n] = { id, tok: await login(`${n}@test.dz`) }; };
  await mk('fm', ['finance_manager']); await mk('acc', ['accountant']); await mk('mm', ['marketing_manager']); await mk('pa', ['promotion_approver']); await mk('rm', ['risk_manager']); await mk('co', ['compliance_officer']); await mk('agent', ['it_agent']);
  await mk('exec', ['executive_viewer']); await mk('plain', ['hr'], ['bi.read']); await mk('ordersonly', ['operations'], ['bi.read']); await mk('nobi', ['dispatcher']);
  for (const [c, n, ty] of [['T12', 'Cash with drivers', 'asset'], ['T20', 'Merchant payable', 'liability'], ['T40', 'Commission', 'revenue'], ['T55', 'Promotion expense', 'expense']]) A[c] = (await as(U.fm.tok).post(`${F}/accounts`, { code: c, name: n, type: ty })).body.id;
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  for (const k of ['orders.delivery_fee_dzd', 'orders.tax_rate_percent']) await as(ceo).patch(`/v1/settings/${k}`, { value: 0, reason: 'fixture: no fee or tax' });
  await as(ceo).patch('/v1/settings/logistics.driver_fee_dzd', { value: 150, reason: 'test fee' });
  const r = await http().post('/v1/merchant/register').send({ businessName: 'm1', ownerName: 'Owner', email: 'm1@m.dz', phone: '0661000001', password: PW, categoryCode: 'restaurants' }); const tok = await login('m1@m.dz');
  await as(ceo).post(`/v1/admin/merchants/${r.body.id}/decision`, { status: 'approved', reason: 'ok ok', commissionRate: 10 }); await as(tok).post('/v1/merchant/branches', { name: 'B', wilaya: 'Alger', commune: 'H', street: 's' });
  m1 = { id: r.body.id, tok, product: (await as(tok).post('/v1/merchant/products', { name: 'Item', basePrice: 600 })).body.id };
  await customer('c1'); await customer('c2'); await customer('c3'); await customer('c4');
  const d = await http().post('/v1/driver/register').send({ fullName: 'Driver One', phone: '0662000001', password: PW, vehicleType: 'motorcycle' });
  await as(ceo).post(`/v1/admin/drivers/${d.body.id}/decision`, { status: 'approved', reason: 'checked docs' }); driver = { tok: await login('0662000001') }; await as(driver.tok).patch('/v1/driver/availability', { availability: 'available' });
});
afterAll(async () => { await t.app.close(); });

describe('with no data yet', () => {
  it('says "cannot be measured" (null), never zero, for averages and rates over nothing; counts are honest zeros', async () => {
    const d = await dash();
    expect(val(d, 'commerce', 'orders_placed')).toBe(0); expect(val(d, 'commerce', 'average_order_value')).toBe(null); expect(val(d, 'commerce', 'cancellation_rate')).toBe(null);
    expect(val(d, 'logistics', 'delivery_success_rate')).toBe(null); expect(val(d, 'logistics', 'avg_delivery_minutes')).toBe(null);
    expect(val(d, 'finance', 'merchant_payable_owed')).toBe(null);               // the accountant has not mapped the account: unknown, not 0
    expect(d.sections.every((s: any) => s.metrics.every((x: any) => x.definition.length > 20))).toBe(true);   // every figure explains itself
  });
});

describe('with a worked example', () => {
  beforeAll(async () => {
    for (const [k, c] of [['cash_with_drivers', 'T12'], ['merchant_payable', 'T20'], ['commission_revenue', 'T40'], ['promotion_expense', 'T55']]) await as(U.fm.tok).put(`${F}/mappings/${k}`, { accountId: A[c] });
    const p = await as(U.mm.tok).post('/v1/admin/promotions', { code: 'OFF200', title: 'Fixture', kind: 'fixed', value: 200, startsAt: iso(-1), endsAt: iso(10) });
    const s = await as(U.mm.tok).post(`/v1/admin/promotions/${p.body.id}/submit`); await decide(U.pa.tok, s.body.approvalId);
    const o1 = await order('c1'); const o2 = await order('c2', 'OFF200'); await order('c3'); const o4 = await order('c4');   // 4 orders placed: o1, o2 (coupon), o3, o4
    await deliver(o1.body.id); await deliver(o2.body.id);
    await t.db.query(`update orders set status='cancelled' where id=$1`, [o4.body.id]);
    await as(C.c1.tok).post(`${S}/tickets`, { category: 'damaged_goods', subject: 'Broken item', description: 'Item arrived broken', orderId: o1.body.id });
    await as(U.rm.tok).post('/v1/admin/risks', { title: 'Big risk', category: 'financial', likelihood: 4, impact: 5 }); await as(U.rm.tok).post('/v1/admin/risks', { title: 'Small risk', category: 'operational', likelihood: 2, impact: 2 });
    await as(U.co.tok).post('/v1/admin/compliance/examples/import', { keys: ['personal_data_protection'] });
    await as(U.agent.tok).post('/v1/admin/it/tickets', { kind: 'incident', title: 'Printer offline', description: 'The kitchen printer is offline.', category: 'hardware' });
    const wh = (await as(ceo).post('/v1/admin/inventory/warehouses', { code: 'WH1', name: 'Main' })).body.id; const it = (await as(ceo).post('/v1/admin/inventory/items', { sku: 'RICE', name: 'Rice' })).body.id;
    await t.db.query('insert into item_levels(warehouse_id,item_id,min_qty) values ($1,$2,10)', [wh, it]); await t.db.query('insert into stock_lots(warehouse_id,item_id,unit_cost,qty) values ($1,$2,50,4)', [wh, it]);
  });
  it('orders: counts, value, average, rate and top merchants match the hand calculation', async () => {
    const d = await dash();
    // placed 4 (o1,o2,o3,o4); completed 2: o1 = 2x600 = 1200, o2 = 1200 - 200 coupon = 1000 -> value 2200.00, average 1100.00; cancelled 1 of 4 = 25.0%; discounts 200.00
    expect(val(d, 'commerce', 'orders_placed')).toBe(4); expect(val(d, 'commerce', 'orders_completed')).toBe(2); expect(val(d, 'commerce', 'gmv_completed')).toBe('2200.00');
    expect(val(d, 'commerce', 'average_order_value')).toBe('1100.00'); expect(val(d, 'commerce', 'cancellation_rate')).toBe(25); expect(val(d, 'commerce', 'discounts_given')).toBe('200.00'); expect(val(d, 'commerce', 'new_customers')).toBe(4);
    expect(sec(d, 'commerce').lists.top_merchants[0]).toMatchObject({ name: 'm1', orders: 2, gmv: '2200.00' });
    expect(val(d, 'promotions', 'coupons_used')).toBe(1); expect(val(d, 'promotions', 'discount_given')).toBe('200.00');
  });
  it('delivery, support, stock, risks, obligations and IT come straight from their tables', async () => {
    const d = await dash();
    expect(val(d, 'logistics', 'deliveries_delivered')).toBe(2); expect(val(d, 'logistics', 'delivery_success_rate')).toBe(100); expect(typeof val(d, 'logistics', 'avg_delivery_minutes')).toBe('number'); expect(val(d, 'logistics', 'drivers_available_now')).toBe(1);
    expect(val(d, 'support', 'tickets_opened')).toBe(1); expect(val(d, 'support', 'tickets_open_now')).toBe(1);
    expect(val(d, 'inventory', 'items_below_minimum')).toBe(1);                                // 4 on hand, minimum 10
    expect(val(d, 'risks', 'risks_open')).toBe(2); expect(val(d, 'risks', 'risks_high_open')).toBe(1);   // 4x5=20 and 2x2=4; threshold 15
    expect(val(d, 'compliance', 'obligations_unverified')).toBe(1); expect(val(d, 'compliance', 'obligations_active')).toBe(0); expect(val(d, 'compliance', 'obligations_overdue')).toBe(0);
    expect(val(d, 'it', 'tickets_open')).toBe(1); expect(val(d, 'it', 'tickets_without_target')).toBe(1);
  });
  it('finance figures come from the ledger and exclude events not yet posted, saying so', async () => {
    let d = await dash();
    expect(val(d, 'finance', 'outbox_pending')).toBe(2); expect(val(d, 'finance', 'merchant_payable_owed')).toBe('0.00'); expect(val(d, 'finance', 'cash_with_drivers')).toBe('0.00');   // mapped, but nothing posted yet
    expect((await as(U.acc.tok).post(`${F}/outbox/process`)).body).toEqual({ posted: 2, blocked: 0 });
    d = await dash();
    // merchant is owed (1200 - 10%) + (1200 - 10%) = 2160.00 (the coupon does not reduce the merchant); drivers hold what customers paid: 1200 + 1000 = 2200.00
    expect(val(d, 'finance', 'merchant_payable_owed')).toBe('2160.00'); expect(val(d, 'finance', 'cash_with_drivers')).toBe('2200.00'); expect(val(d, 'finance', 'outbox_pending')).toBe(0); expect(val(d, 'finance', 'outbox_blocked')).toBe(0);
    expect(val(d, 'finance', 'supplier_payable_owed')).toBe(null);                              // never mapped
  });
  it('a period with no activity reports counts of zero and null for averages', async () => {
    const d = await dash(U.exec.tok, '?from=2020-01-01&to=2020-01-31');
    expect(val(d, 'commerce', 'orders_placed')).toBe(0); expect(val(d, 'commerce', 'average_order_value')).toBe(null); expect(val(d, 'logistics', 'delivery_success_rate')).toBe(null);
    expect(val(d, 'commerce', 'gmv_completed')).toBe('0.00'); expect(val(d, 'promotions', 'discount_given')).toBe('0.00');   // money always has two decimals
    expect(d.period).toMatchObject({ from: '2020-01-01', to: '2020-01-31', timezone: 'Africa/Algiers' });
  });
});

describe('daily series, wilaya breakdown and spreadsheet export', () => {
  const trend = async (tok = U.exec.tok, q = '') => (await as(tok).get(`${B}/trend${q}`)).body;
  const sum = (a: any[]) => a.reduce((x, y) => x + Number(y), 0);
  it('one value per local day; quiet days are zeros, not gaps; totals match the dashboard', async () => {
    const d = await dash(); const tr = await trend();
    expect(tr.days).toHaveLength(30); expect(tr.days[0]).toBe(d.period.from); expect(tr.days[29]).toBe(d.period.to);
    expect(tr.series.orders_placed).toHaveLength(30); expect(sum(tr.series.orders_placed)).toBe(4); expect(tr.series.orders_placed[29]).toBe(4);   // all placed today
    expect(tr.series.gmv_completed[29]).toBe('2200.00'); expect(tr.series.gmv_completed[0]).toBe('0.00');
    expect(sum(tr.series.orders_completed)).toBe(2); expect(sum(tr.series.deliveries_delivered)).toBe(2); expect(sum(tr.series.tickets_opened)).toBe(1);
  });
  it('a series appears only for readers who may see its section', async () => {
    expect(Object.keys((await trend(U.ordersonly.tok)).series).sort()).toEqual(['gmv_completed', 'orders_completed', 'orders_placed']);
    expect((await trend(U.plain.tok)).series).toEqual({});
    expect((await as(U.nobi.tok).get(`${B}/trend`)).status).toBe(403);
    expect((await as(U.exec.tok).get(`${B}/trend?from=2020-01-01&to=2022-01-01`)).status).toBe(400);
  });
  it('orders by delivery wilaya', async () => {
    expect(sec(await dash(), 'commerce').lists.by_wilaya).toEqual([{ wilaya: 'Alger', orders: 4, completed: 2, gmv: '2200.00' }]);
    expect(sec((await as(U.exec.tok).get(`${B}/executive`)).body, 'commerce').lists).toBeUndefined();
  });
  it('the dashboard and the series download as CSV, with the same permissions', async () => {
    const r = await as(U.exec.tok).get(`${B}/dashboard.csv`);
    expect(r.status).toBe(200); expect(r.headers['content-type']).toMatch(/^text\/csv/); expect(r.headers['content-disposition']).toContain('dashboard.csv');
    const lines = r.text.trim().split('\r\n');
    expect(lines[0]).toBe('section,metric,label,value,unit,previous,change,change_kind,period_from,period_to,previous_from,previous_to');
    expect(lines.find(l => l.startsWith('commerce,orders_placed,'))).toMatch(/^commerce,orders_placed,Orders placed,4,count,0,,,/);
    expect(lines.find(l => l.startsWith('support,tickets_open_now,'))).toMatch(/,1,count,,,,\d{4}-\d{2}-\d{2},\d{4}-\d{2}-\d{2},,$/);   // a picture of now: no previous
    const own = (await as(U.ordersonly.tok).get(`${B}/dashboard.csv`)).text.trim().split('\r\n').slice(1);
    expect(own.length).toBeGreaterThan(0); expect(own.every(l => l.startsWith('commerce,'))).toBe(true);
    expect((await as(U.nobi.tok).get(`${B}/dashboard.csv`)).status).toBe(403);
    const t2 = (await as(U.exec.tok).get(`${B}/trend.csv`)).text.trim().split('\r\n');
    expect(t2[0]).toBe('date,orders_placed,orders_completed,gmv_completed,deliveries_delivered,deliveries_failed,tickets_opened'); expect(t2).toHaveLength(31);
  });
});

describe('comparison with the period just before', () => {
  const metric = (d: any, s: string, k: string) => sec(d, s).metrics.find((x: any) => x.key === k);
  it('the change is in percent of the previous value, in points for rates, and unknown rather than invented', () => {
    expect(changeOf('count', 6, 4)).toEqual({ kind: 'percent', value: 50 }); expect(changeOf('DZD', '900.00', '1200.00')).toEqual({ kind: 'percent', value: -25 });
    expect(changeOf('count', 1, 3)).toEqual({ kind: 'percent', value: -66.7 });
    expect(changeOf('percent', 25, 40)).toEqual({ kind: 'points', value: -15 });                    // 40% -> 25% is 15 points down, not -37.5%
    expect(changeOf('count', 5, 0)).toBe(null);                                                   // from nothing: no percentage exists
    expect(changeOf('DZD', null, '10.00')).toBe(null); expect(changeOf('percent', 10, null)).toBe(null);
  });
  it('the previous period has the same length and ends the day before', async () => {
    const d = await dash(U.exec.tok, '?from=2026-03-01&to=2026-03-31');
    expect(d.period.previous).toEqual({ from: '2026-01-29', to: '2026-02-28' });                  // 31 days before 1 March
    expect((await dash(U.exec.tok, '?from=2026-03-10&to=2026-03-10')).period.previous).toEqual({ from: '2026-03-09', to: '2026-03-09' });
  });
  it('the worked example seen from the next 30 days: everything is in "before", and pictures of now have no "before"', async () => {
    const today = (await dash()).period.to;
    const d = await dash(U.exec.tok, `?from=${addDays(today, 1)}&to=${addDays(today, 30)}`);       // previous period = the last 30 days, which hold the example
    expect(metric(d, 'commerce', 'orders_placed')).toMatchObject({ value: 0, previous: 4, change: { kind: 'percent', value: -100 } });
    expect(metric(d, 'commerce', 'gmv_completed')).toMatchObject({ value: '0.00', previous: '2200.00', change: { kind: 'percent', value: -100 } });
    expect(metric(d, 'commerce', 'cancellation_rate')).toMatchObject({ value: null, previous: 25, change: null });   // no orders now: no rate, so no change
    expect(metric(d, 'promotions', 'coupons_used')).toMatchObject({ previous: 1 }); expect(metric(d, 'support', 'tickets_opened')).toMatchObject({ previous: 1 });
    for (const [s, k] of [['support', 'tickets_open_now'], ['logistics', 'drivers_available_now'], ['risks', 'risks_open'], ['finance', 'outbox_pending']]) {
      expect(metric(d, s, k)).not.toHaveProperty('previous'); expect(metric(d, s, k)).not.toHaveProperty('change');
    }
    const now = await dash();                                                                       // the 30 days before the example are empty
    expect(metric(now, 'commerce', 'orders_placed')).toMatchObject({ value: 4, previous: 0, change: null });
  });
  it('no section is computed for "before" that the reader may not see', async () => {
    const o = await dash(U.ordersonly.tok); expect(o.sections.map((s: any) => s.key)).toEqual(['commerce']);
    expect(o.sections[0].metrics.find((x: any) => x.key === 'orders_placed')).toHaveProperty('previous');
  });
});

describe('who sees what', () => {
  it('a section appears only for people who hold that domain permission; bi.read alone shows nothing', async () => {
    expect((await dash(U.plain.tok)).sections).toEqual([]);
    const o = await dash(U.ordersonly.tok); expect(o.sections.map((s: any) => s.key)).toEqual(['commerce']);
    expect((await as(U.nobi.tok).get(`${B}/dashboard`)).status).toBe(403);
    const full = await dash(); expect(full.sections.map((s: any) => s.key)).toEqual(expect.arrayContaining(['commerce', 'logistics', 'finance', 'risks', 'it', 'compliance', 'promotions']));
  });
  it('the executive summary needs its own permission, stays inside what the reader may see, and carries fewer figures', async () => {
    expect((await as(U.ordersonly.tok).get(`${B}/executive`)).status).toBe(403);
    const e = (await as(U.exec.tok).get(`${B}/executive`)).body; expect(e.summaryOnly).toBe(true);
    const full = await dash(); expect(sec(e, 'commerce').metrics.length).toBeLessThan(sec(full, 'commerce').metrics.length); expect(sec(e, 'commerce').lists).toBeUndefined();
    expect(e.sections.flatMap((s: any) => s.metrics).every((x: any) => x.definition && x.unit)).toBe(true);
  });
  it('rejects bad or oversized periods', async () => {
    for (const q of ['?from=2030-02-01&to=2030-01-01', '?from=2020-01-01&to=2022-01-01', '?from=abc']) expect((await as(U.exec.tok).get(`${B}/dashboard${q}`)).status).toBe(400);
  });
});

describe('people are told about orders (feeds the inbox and push)', () => {
  it('the shop hears of each new order, the driver of each new job, the customer of acceptance, the road and delivery', async () => {
    const rows = (await t.db.query(`select u.email, u.phone, n.kind, n.params from notifications n join users u on u.id=n.user_id`)).rows;
    const of = (pred: (r: any) => boolean) => rows.filter(pred).map((r: any) => r.kind);
    expect(of(r => r.email === 'm1@m.dz').filter((k: string) => k === 'new_order').length).toBe(4);                 // 4 orders placed with m1
    expect(of(r => r.phone === '+213662000001').filter((k: string) => k === 'new_job').length).toBe(2);             // 2 assigned to the driver
    const c1 = of(r => r.phone === (rows.find((x: any) => x.kind === 'order_delivered')?.phone));
    expect(c1).toEqual(expect.arrayContaining(['order_accepted', 'order_on_the_way', 'order_delivered']));
    expect(rows.filter((r: any) => r.kind === 'new_order').every((r: any) => /^ORD-\d{8}$/.test(r.params.order))).toBe(true);
  });
});

describe('days are company days, not UTC days', () => {
  it('an order at 00:30 in Algiers counts on that local day, though it is still the previous day in UTC', async () => {
    const id = (await t.db.query(`select id from orders where status not in ('completed','cancelled') limit 1`)).rows[0].id;
    await t.db.query(`update orders set created_at='2020-03-29T23:30:00Z' where id=$1`, [id]);   // 30 March 00:30 in Africa/Algiers (UTC+1)
    const tr = (await as(U.exec.tok).get(`${B}/trend?from=2020-03-29&to=2020-03-30`)).body;
    expect(tr.days).toEqual(['2020-03-29', '2020-03-30']); expect(tr.series.orders_placed).toEqual([0, 1]);
  });
});
