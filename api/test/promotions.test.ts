import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { PromotionsService } from '../src/modules/promotions/promotions.service';

// Chart codes, prices, commission, point rates and coupon values are TEST FIXTURES (invented), not business policy.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: e, password: pw })).body.accessToken as string;
const F = '/v1/admin/finance', P = '/v1/admin/promotions', S = '/v1/shop';
const A: Record<string, string> = {}; const U: Record<string, { id: string; tok: string }> = {};
let ceo: string, fm: string, acc: string, settle: string, seq = 0;
const M: Record<string, { id: string; tok: string; product: string }> = {};
const C: Record<string, { id: string; tok: string; addressId: string }> = {};
let driver: { tok: string };
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
const bal = async (code: string) => Number((await t.db.query(`select coalesce(sum(l.debit-l.credit),0) as b from journal_lines l join journal_entries e on e.id=l.entry_id where e.status='posted' and l.account_id=$1`, [A[code]])).rows[0].b);
const iso = (d: number) => new Date(Date.now() + d * 86400000).toISOString();

async function merchant(key: string, commission: number) {
  const r = await http().post('/v1/merchant/register').send({ businessName: key, ownerName: 'Owner', email: `${key}@m.dz`, phone: `0661${String(++seq).padStart(6, '0')}`, password: PW, categoryCode: 'restaurants' });
  const tok = await login(`${key}@m.dz`);
  await as(ceo).post(`/v1/admin/merchants/${r.body.id}/decision`, { status: 'approved', reason: 'ok ok', commissionRate: commission });
  await as(tok).post('/v1/merchant/branches', { name: 'B', wilaya: 'Alger', commune: 'H', street: 's' });
  M[key] = { id: r.body.id, tok, product: (await as(tok).post('/v1/merchant/products', { name: 'Item', basePrice: 600 })).body.id };
}
async function customer(key: string) {
  const phone = `0557${String(++seq).padStart(6, '0')}`;
  await http().post('/v1/shop/register').send({ phone, fullName: `Customer ${key}`, password: 'secret-pass' });
  await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0] });
  const tok = await login(phone, 'secret-pass');
  C[key] = { id: '', tok, addressId: (await as(tok).post('/v1/shop/addresses', { label: 'H', wilaya: 'Alger', commune: 'X', street: 's' })).body.id };
  C[key].id = (await t.db.query(`select id from users where user_type='customer' order by created_at desc limit 1`)).rows[0].id;
}
const fill = (who: string, m = 'm1') => as(C[who].tok).put(`${S}/cart/items`, { productId: M[m].product, qty: 2 });   // 2 x 600 = 1200
const order = async (who: string, coupon?: string, m = 'm1') => { await fill(who, m); return as(C[who].tok).post(`${S}/orders`, { addressId: C[who].addressId, paymentMethod: 'cod', ...(coupon ? { couponCode: coupon } : {}) }, { 'Idempotency-Key': `promo-${++seq}-${Date.now()}` }); };
async function deliver(id: string, m = 'm1') {
  for (const to of ['accepted', 'preparing', 'ready']) await as(M[m].tok).post(`/v1/merchant/orders/${id}/transition`, { to });
  const a = await as(ceo).post(`/v1/admin/dispatch/orders/${id}/assign`, {}); await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/accept`);
  const tn = (await t.db.query('select tracking_no from parcels where order_id=$1', [id])).rows[0].tracking_no; await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/pickup`, { trackingNo: tn });
  await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/deliver`, { code: (await t.db.query('select delivery_code from orders where id=$1', [id])).rows[0].delivery_code });
}
const newPromo = (o: object = {}) => as(U.mm.tok).post(P, { code: `C${++seq}X`, title: 'Test coupon', kind: 'percent', value: 10, startsAt: iso(-1), endsAt: iso(30), ...o });
async function activate(o: object = {}) { const c = await newPromo(o); const s = await as(U.mm.tok).post(`${P}/${c.body.id}/submit`); expect((await decide(U.pa.tok, s.body.approvalId)).body.status).toBe('approved'); return c.body as { id: string; code: string }; }

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  const mk = async (n: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, `${n}@test.dz`); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); U[n] = { id, tok: await login(`${n}@test.dz`) }; };
  await mk('fm', ['finance_manager']); await mk('acc', ['accountant']); await mk('mm', ['marketing_manager']); await mk('mm2', ['marketing_manager']); await mk('pa', ['promotion_approver']); await mk('combo', ['marketing_manager', 'promotion_approver']); await mk('none', []);
  fm = U.fm.tok; acc = U.acc.tok;
  for (const [c, n, ty] of [['T10', 'Till', 'asset'], ['T12', 'Cash with drivers', 'asset'], ['T20', 'Merchant payable', 'liability'], ['T30', 'Equity', 'equity'], ['T40', 'Commission', 'revenue'], ['T55', 'Promotion expense', 'expense']]) A[c] = (await as(fm).post(`${F}/accounts`, { code: c, name: n, type: ty })).body.id;
  for (const [k, c] of [['cash_with_drivers', 'T12'], ['merchant_payable', 'T20'], ['commission_revenue', 'T40']]) await as(fm).put(`${F}/mappings/${k}`, { accountId: A[c] });   // promotion_expense is left unmapped on purpose
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  await as(ceo).patch('/v1/settings/logistics.driver_fee_dzd', { value: 150, reason: 'test fee' });
  await merchant('m1', 10); await merchant('m2', 10);
  await customer('c1'); await customer('c2'); await customer('c3');
  const d = await http().post('/v1/driver/register').send({ fullName: 'Driver One', phone: '0662000001', password: PW, vehicleType: 'motorcycle' });
  await as(ceo).post(`/v1/admin/drivers/${d.body.id}/decision`, { status: 'approved', reason: 'checked docs' }); driver = { tok: await login('0662000001') }; await as(driver.tok).patch('/v1/driver/availability', { availability: 'available' });
  settle = ceo;
});
afterAll(async () => { await t.app.close(); });

describe('coupon lifecycle', () => {
  it('validates input, normalises the code, and refuses duplicates', async () => {
    expect((await newPromo({ value: 150 })).body.code).toBe('percent_over_100');
    expect((await newPromo({ startsAt: iso(5), endsAt: iso(1) })).body.code).toBe('window_invalid');
    expect((await newPromo({ kind: 'fixed', value: 0 })).status).toBe(400);
    const a = await newPromo({ code: 'welcome-1' }); expect(a.body).toMatchObject({ code: 'WELCOME-1', status: 'draft' });
    expect((await newPromo({ code: 'WELCOME-1' })).body.code).toBe('coupon_code_exists');
    expect((await as(U.none.tok).post(P, { code: 'NOPE1', title: 'No rights', kind: 'fixed', value: 5, startsAt: iso(0), endsAt: iso(2) })).status).toBe(403);
  });
  it('cannot be submitted until the accountant has chosen the expense account; then needs approval by someone else', async () => {
    const c = await newPromo({ code: 'NEEDMAP' });
    expect((await as(U.mm.tok).post(`${P}/${c.body.id}/submit`)).body.code).toBe('accounting_not_configured');
    await as(fm).put(`${F}/mappings/promotion_expense`, { accountId: A.T55 });
    const s = await as(U.mm.tok).post(`${P}/${c.body.id}/submit`); expect(s.body.status).toBe('pending_approval');
    expect((await decide(U.mm.tok, s.body.approvalId)).status).toBe(403);
    expect((await decide(U.pa.tok, s.body.approvalId)).body.status).toBe('approved');
    expect((await as(U.mm.tok).get(`${P}/${c.body.id}`)).body.status).toBe('active');
    expect((await as(U.mm.tok).post(`${P}/${c.body.id}/submit`)).body.code).toBe('coupon_not_draft');
  });
  it('whoever created a coupon cannot approve it, even when someone else submitted it', async () => {
    const c = await as(U.combo.tok).post(P, { code: 'OWNED', title: 'Own coupon', kind: 'fixed', value: 100, startsAt: iso(-1), endsAt: iso(5) });
    const s = await as(U.mm2.tok).post(`${P}/${c.body.id}/submit`);
    expect((await decide(U.combo.tok, s.body.approvalId)).body.code).toBe('separation_of_duties');
    expect((await decide(U.pa.tok, s.body.approvalId, 'rejected')).body.status).toBe('rejected');
  });
  it('a paused coupon cannot be used and can be resumed', async () => {
    const c = await activate({ code: 'PAUSEME' });
    expect((await as(U.mm.tok).post(`${P}/${c.id}/pause`)).body.status).toBe('paused'); await fill('c1');
    expect((await as(C.c1.tok).post(`${S}/coupons/check`, { code: 'PAUSEME' })).body.code).toBe('coupon_invalid');
    expect((await as(U.mm.tok).post(`${P}/${c.id}/resume`)).body.status).toBe('active');
    expect((await as(U.mm.tok).post(`${P}/${c.id}/resume`)).body.code).toBe('coupon_status_invalid');
  });
});

describe('using a coupon at checkout', () => {
  it('quotes the discount on the cart, applies a percentage with its cap, and keeps the books balanced', async () => {
    const c = await activate({ code: 'TEN', value: 10, maxDiscount: 150 });
    await fill('c1'); const q = await as(C.c1.tok).post(`${S}/coupons/check`, { code: 'ten' }); expect(q.body).toEqual({ subtotal: '1200.00', discount: '120.00', subtotalAfterDiscount: '1080.00' });
    const o = await order('c1', 'TEN'); expect(o.status).toBe(201);
    const row = (await t.db.query('select * from orders where id=$1', [o.body.id])).rows[0];
    expect(Number(row.discount_total)).toBe(120); expect(Number(row.total)).toBe(Number(row.subtotal) - 120 + Number(row.delivery_fee) + Number(row.tax_total));
    expect((await t.db.query('select used_count from promotions where id=$1', [c.id])).rows[0].used_count).toBe(1);
    expect((await t.db.query('select discount::text as d from promotion_redemptions where order_id=$1', [o.body.id])).rows[0].d).toBe('120.00');
    expect((await order('c1', 'TEN')).body.code).toBe('coupon_already_used');               // one per customer by default
    const big = await activate({ code: 'BIGCAP', value: 50, maxDiscount: 100 });
    const o2 = await order('c2', 'BIGCAP'); expect(Number((await t.db.query('select discount_total from orders where id=$1', [o2.body.id])).rows[0].discount_total)).toBe(100); void big;
  });
  it('refuses wrong merchant, below-minimum, not-yet-started, expired, and unknown codes with clear reasons', async () => {
    await activate({ code: 'ONLYM2', merchantId: M.m2.id }); await activate({ code: 'MIN5K', minSubtotal: 5000 });
    await activate({ code: 'LATER', startsAt: iso(2), endsAt: iso(9) }); const ex = await activate({ code: 'OLDONE' });
    await t.db.query(`update promotions set starts_at = now() - interval '10 days', ends_at = now() - interval '1 day' where id=$1`, [ex.id]);
    expect((await order('c3', 'ONLYM2')).body.code).toBe('coupon_wrong_merchant'); expect((await order('c3', 'MIN5K')).body.code).toBe('coupon_below_minimum');
    expect((await order('c3', 'LATER')).body.code).toBe('coupon_not_started'); expect((await order('c3', 'OLDONE')).body.code).toBe('coupon_expired');
    expect((await order('c3', 'NOSUCH')).body.code).toBe('coupon_invalid');
    expect((await t.db.query(`select count(*)::int as n from orders where customer_id=$1`, [C.c3.id])).rows[0].n).toBe(0);   // a refused coupon never creates a half order
  });
  it('a coupon with one use left goes to exactly one of two customers ordering at the same moment', async () => {
    const c = await activate({ code: 'LASTONE', maxUses: 1, perCustomerLimit: 5 });
    await fill('c2'); await fill('c3');
    const go = (who: string) => as(C[who].tok).post(`${S}/orders`, { addressId: C[who].addressId, paymentMethod: 'cod', couponCode: 'LASTONE' }, { 'Idempotency-Key': `race-${who}-${Date.now()}` });
    const [a, b] = await Promise.all([go('c2'), go('c3')]);
    expect([a.status, b.status].sort()).toEqual([201, 400]); expect([a.body.code, b.body.code].filter(Boolean)).toEqual(['coupon_exhausted']);
    expect((await t.db.query('select used_count from promotions where id=$1', [c.id])).rows[0].used_count).toBe(1);
  });
  it('a coupon used on an order that is cancelled or refused is given back, once; a delivered order keeps it', async () => {
    const c = await activate({ code: 'BACKAGAIN', maxUses: 1, perCustomerLimit: 1 });
    const used = async () => (await t.db.query('select used_count from promotions where id=$1', [c.id])).rows[0].used_count;
    const o1 = await order('c2', 'BACKAGAIN'); expect(o1.status).toBe(201); expect(await used()).toBe(1);
    expect((await order('c2', 'BACKAGAIN')).body.code).toBe('coupon_exhausted');
    expect((await as(C.c2.tok).post(`${S}/orders/${o1.body.id}/transition`, { to: 'cancelled', reason: 'changed my mind' })).status).toBe(200);
    expect(await used()).toBe(0);
    const o2 = await order('c2', 'BACKAGAIN'); expect(o2.status).toBe(201); expect(await used()).toBe(1);   // the same customer may use it again
    expect((await as(M.m1.tok).post(`/v1/merchant/orders/${o2.body.id}/transition`, { to: 'rejected', reason: 'out of stock' })).status).toBe(200);
    expect(await used()).toBe(0);
    const o3 = await order('c3', 'BACKAGAIN'); await deliver(o3.body.id); expect(await used()).toBe(1);
    expect((await t.db.query('select count(*)::int n from promotion_redemption_releases')).rows[0].n).toBe(2);
    const report = (await as(U.mm.tok).get(`${P}/${c.id}`)).body;
    expect(report.redemptions.map((r: any) => r.released).sort()).toEqual([false, true, true]);
    expect(Number(report.total_discount)).toBe(Number(report.redemptions.find((r: any) => !r.released).discount));
    await expect(t.db.query('delete from promotion_redemption_releases')).rejects.toThrow();
  });
  it('a discount never exceeds the subtotal and a coupon needs no tax change', async () => {
    await activate({ code: 'HUGE', kind: 'fixed', value: 5000, perCustomerLimit: 9 });
    const o = await order('c3', 'HUGE'); const r = (await t.db.query('select subtotal, discount_total, total, tax_total from orders where id=$1', [o.body.id])).rows[0];
    expect(Number(r.discount_total)).toBe(Number(r.subtotal)); expect(Number(r.total)).toBe(Number(r.tax_total) + Number((await t.db.query('select delivery_fee from orders where id=$1', [o.body.id])).rows[0].delivery_fee));
  });
  it('the database refuses a merchant-funded coupon, an over-limit use count and edits to redemptions', async () => {
    await expect(t.db.query(`update promotions set funded_by='merchant' where company_id=$1`, [t.boot.companyId])).rejects.toThrow();
    await expect(t.db.query(`update promotions set used_count = max_uses + 1 where code='LASTONE'`)).rejects.toThrow();
    await expect(t.db.query(`update promotion_redemptions set discount=1`)).rejects.toThrow(); await expect(t.db.query(`delete from promotion_redemptions`)).rejects.toThrow();
  });
});

describe('accounting', () => {
  it('a discounted order books the discount as the company\'s expense; the merchant is paid on the undiscounted subtotal', async () => {
    await activate({ code: 'BOOKED', value: 10, perCustomerLimit: 9 });
    const o = await order('c1', 'BOOKED'); await deliver(o.body.id);
    const out = (await as(acc).post(`${F}/outbox/process`)).body; expect(out.blocked).toBe(0);
    expect(await bal('T55')).toBeGreaterThanOrEqual(120);
    const e = (await t.db.query(`select sum(l.debit)::text as d, sum(l.credit)::text as c from journal_entries e join journal_lines l on l.entry_id=e.id where e.source_id=$1 and e.source_type='order_completed'`, [o.body.id])).rows[0]; expect(e.d).toBe(e.c);
    const merchantCr = (await t.db.query(`select l.credit::text as c from journal_entries e join journal_lines l on l.entry_id=e.id where e.source_id=$1 and l.account_id=$2`, [o.body.id, A.T20])).rows[0].c; expect(merchantCr).toBe('1080.00');   // 1200 less 10% commission, unaffected by the coupon
    const pre = (await as(settle).get(`${F}/settlements/merchants/preview?merchantId=${M.m1.id}`)); expect(pre.status).toBe(200);
  });
  it('a discount with no recorded coupon behind it is blocked, not posted', async () => {
    const o = await order('c2'); await deliver(o.body.id);
    await t.db.query(`update orders set discount_total=100, total=total-100 where id=$1`, [o.body.id]);
    const out = (await as(acc).post(`${F}/outbox/process`)).body; expect(out.blocked).toBeGreaterThanOrEqual(1);
    expect((await t.db.query(`select blocked_reason from finance_outbox where ref_id=$1`, [o.body.id])).rows[0].blocked_reason).toBe('discount_without_promotion');
  });
});

describe('loyalty', () => {
  const svc = () => t.get(PromotionsService);
  it('is off until management sets the rates: no points, no vouchers', async () => {
    expect(await svc().awardFor(t.boot.companyId)).toEqual({ awarded: 0, disabled: true });
    expect((await as(C.c1.tok).post(`${S}/loyalty/redeem`, { points: 10 })).body.code).toBe('loyalty_off');
    expect((await as(C.c1.tok).get(`${S}/loyalty`)).body).toMatchObject({ enabled: false, balance: 0 });
  });
  it('awards points once per completed order, on what the customer paid for goods', async () => {
    await as(ceo).patch('/v1/settings/loyalty.points_per_100_dzd', { value: 5, reason: 'test rate' });
    await as(ceo).patch('/v1/settings/loyalty.voucher_dzd_per_point', { value: 2, reason: 'test value' });
    const before = await svc().awardFor(t.boot.companyId); expect(before.disabled).toBe(false); expect(before.awarded).toBeGreaterThanOrEqual(1);
    expect(await svc().awardFor(t.boot.companyId)).toMatchObject({ awarded: 0 });                   // idempotent
    const mine = (await as(C.c1.tok).get(`${S}/loyalty`)).body; expect(mine.enabled).toBe(true);
    const pts = (await t.db.query(`select points from loyalty_ledger l join orders o on o.id=l.order_id where l.customer_id=$1 and o.discount_total > 0`, [C.c1.id])).rows[0].points;
    expect(pts).toBe(54);                                                                            // 1200 - 120 discount = 1080 paid for goods; 5 points per 100 DZD
    expect((await t.db.query(`select count(*)::int as n from loyalty_ledger where kind='earn' and order_id in (select id from orders where status <> 'completed')`)).rows[0].n).toBe(0);
  });
  it('points become a single-use voucher for that customer only; balance cannot go negative; the ledger is permanent', async () => {
    const bal0 = (await as(C.c1.tok).get(`${S}/loyalty`)).body.balance; expect(bal0).toBeGreaterThanOrEqual(54);
    expect((await as(C.c1.tok).post(`${S}/loyalty/redeem`, { points: bal0 + 1 })).body.code).toBe('not_enough_points');
    const v = await as(C.c1.tok).post(`${S}/loyalty/redeem`, { points: 20 }); expect(v.body).toMatchObject({ value: '40.00', pointsLeft: bal0 - 20 }); expect(v.body.code).toMatch(/^LV-[0-9A-F]{10}$/);
    await fill('c2'); expect((await as(C.c2.tok).post(`${S}/coupons/check`, { code: v.body.code })).body.code).toBe('coupon_invalid');   // someone else's voucher
    await fill('c1'); expect((await as(C.c1.tok).post(`${S}/coupons/check`, { code: v.body.code })).body.discount).toBe('40.00');
    const o = await order('c1', v.body.code); expect(o.status).toBe(201);
    expect((await order('c1', v.body.code)).body.code).toBe('coupon_exhausted');                      // single use: now used up
    await expect(t.db.query(`update loyalty_ledger set points=1`)).rejects.toThrow(); await expect(t.db.query(`delete from loyalty_ledger`)).rejects.toThrow();
    expect((await as(C.c1.tok).get(`${S}/loyalty`)).body.history.some((h: any) => h.kind === 'redeem' && h.points === -20)).toBe(true);
  });
  it('staff can adjust points with a reason, never below zero, and it is audited', async () => {
    const a = await as(U.mm.tok).post(`${P}/loyalty/adjust`, { customerId: C.c3.id, points: 100, note: 'Goodwill after a late delivery' }); expect(a.body.balance).toBeGreaterThanOrEqual(100);
    expect((await as(U.mm.tok).post(`${P}/loyalty/adjust`, { customerId: C.c3.id, points: -100000, note: 'Too much to take away' })).body.code).toBe('not_enough_points');
    expect((await as(U.none.tok).post(`${P}/loyalty/adjust`, { customerId: C.c3.id, points: 5, note: 'No rights here' })).status).toBe(403);
    for (const act of ['promotion.created', 'loyalty.redeemed', 'loyalty.adjusted']) expect(Number((await t.db.query('select count(*)::int as n from audit_events where action=$1', [act])).rows[0].n), act).toBeGreaterThan(0);
  });
});
