import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { toCents, fromCents } from '../src/common/money';

type T = Awaited<ReturnType<typeof setup>>;
let t: T;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
  del: (u: string) => http().delete(u).set('Authorization', `Bearer ${tok}`),
});
const login = async (id: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: id, password: pw })).body.accessToken as string;

async function newCustomer(phone: string, verify = true) {
  const r = await http().post('/v1/shop/register').send({ phone, fullName: 'Cust ' + phone, password: 'secret-pass' });
  expect(r.status).toBe(201);
  const norm = normalizePhone(phone)!;
  if (verify) {
    const code = t.sms.last(norm)!.text.match(/\d{6}/)![0];
    expect((await http().post('/v1/shop/phone/verify').send({ phone, code })).status).toBe(200);
  }
  const tok = await login(phone, 'secret-pass');
  const addr = await as(tok).post('/v1/shop/addresses', { label: 'Home', wilaya: 'Alger', commune: 'Bab Ezzouar', street: '12 rue Didouche' });
  return { tok, addressId: addr.body.id as string };
}
async function newMerchant(name: string, email: string, phone: string, category = 'restaurants') {
  const r = await http().post('/v1/merchant/register').send({ businessName: name, ownerName: 'Owner', email, phone, password: PW, categoryCode: category });
  expect(r.status).toBe(201);
  return { id: r.body.id as string, tok: await login(email) };
}

let ceo: string, hr: string;
beforeAll(async () => {
  t = await setup();
  ceo = await login('ceo@test.dz');
  await seedUser(t.db, t.boot, 'hr@test.dz', 'hr'); hr = await login('hr@test.dz');
  for (const [code, en] of [['restaurants', 'Restaurants'], ['grocery', 'Grocery']])
    expect((await as(ceo).post('/v1/admin/categories', { code, names: { dz: en, ar: en, fr: en, en } })).status).toBe(201);
});
afterAll(async () => { await t.app.close(); });

describe('helpers', () => {
  it('normalizes Algerian mobile numbers and rejects others', () => {
    expect(normalizePhone('0550 12 34 56')).toBe('+213550123456');
    expect(normalizePhone('+213 661 23 45 67')).toBe('+213661234567');
    expect(normalizePhone('00213771234567')).toBe('+213771234567');
    expect(normalizePhone('0211234567')).toBeNull(); expect(normalizePhone('abc')).toBeNull(); expect(normalizePhone('+33612345678')).toBeNull();
  });
  it('money math is exact in centimes', () => { expect(toCents('19.99') * 3).toBe(5997); expect(fromCents(5997)).toBe('59.97'); });
});

describe('customer registration and phone verification', () => {
  it('registers, and gets no session until the phone is verified by OTP', async () => {
    const r = await http().post('/v1/shop/register').send({ phone: '0550000001', fullName: 'Cust 1', password: 'secret-pass' }); expect(r.status).toBe(201);
    const l = await http().post('/v1/auth/login').send({ identifier: '0550000001', password: 'secret-pass' });
    expect(l.status).toBe(403); expect(l.body.code).toBe('phone_not_verified'); expect(l.body.accessToken).toBeUndefined();
    expect((await http().post('/v1/auth/login').send({ identifier: '0550000001', password: 'wrong-password' })).status).toBe(401);   // a wrong password learns nothing about the phone state
    expect((await http().post('/v1/shop/phone/verify').send({ phone: '0550000001', code: t.sms.last('+213550000001')!.text.match(/\d{6}/)![0] })).status).toBe(200);
    const tok = await login('0550000001', 'secret-pass'); expect((await as(tok).get('/v1/shop/me')).body.phone_verified).toBe(true);
  });
  it('registering again over an UNVERIFIED number replaces the earlier claim, so nobody can squat on someone else\'s phone', async () => {
    await http().post('/v1/shop/register').send({ phone: '0550000077', fullName: 'Attacker', password: 'attacker-pass' });
    const r = await http().post('/v1/shop/register').send({ phone: '0550000077', fullName: 'Real owner', password: 'owner-pass-1' }); expect(r.status).toBe(201);
    expect(r.body.otpSent).toBe(false);                       // the SMS limit still applies, so re-registering cannot be used to flood someone's phone
    await t.db.query(`update phone_otps set created_at = created_at - interval '10 minutes' where phone='+213550000077'`);
    expect((await http().post('/v1/shop/phone/resend').send({ phone: '0550000077' })).status).toBe(200);
    await http().post('/v1/shop/phone/verify').send({ phone: '0550000077', code: t.sms.last('+213550000077')!.text.match(/\d{6}/)![0] });
    expect((await http().post('/v1/auth/login').send({ identifier: '0550000077', password: 'attacker-pass' })).status).toBe(401);   // the squatter's password died with the replaced claim
    expect((await http().post('/v1/auth/login').send({ identifier: '0550000077', password: 'owner-pass-1' })).status).toBe(200);
    expect((await http().post('/v1/shop/register').send({ phone: '0550000077', fullName: 'Late attacker', password: 'attacker-pass' })).status).toBe(409);   // verified numbers cannot be re-registered
  });
  it('rejects duplicate phones and invalid numbers', async () => {
    expect((await http().post('/v1/shop/register').send({ phone: '0550000001', fullName: 'Dup', password: 'secret-pass' })).status).toBe(409);
    expect((await http().post('/v1/shop/register').send({ phone: '12345', fullName: 'Bad', password: 'secret-pass' })).status).toBe(400);
  });
  it('locks the OTP after 5 wrong attempts, even for the right code', async () => {
    await http().post('/v1/shop/register').send({ phone: '0550000002', fullName: 'Otp', password: 'secret-pass' });
    const code = t.sms.last('+213550000002')!.text.match(/\d{6}/)![0];
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await http().post('/v1/shop/phone/verify').send({ phone: '0550000002', code: wrong })).status).toBe(401);
    expect((await http().post('/v1/shop/phone/verify').send({ phone: '0550000002', code })).status).toBe(401);
  });
  it('does not allow an immediate OTP resend', async () => {
    await http().post('/v1/shop/register').send({ phone: '0550000003', fullName: 'Re', password: 'secret-pass' });
    const n = t.sms.sent.length;
    await http().post('/v1/shop/phone/resend').send({ phone: '0550000003' });
    expect(t.sms.sent.length).toBe(n);
  });
});

describe('merchant onboarding and marketplace visibility', () => {
  let m: { id: string; tok: string }; let customer: { tok: string; addressId: string };
  beforeAll(async () => { m = await newMerchant('Dar Sidi', 'owner1@m.dz', '0661000001'); customer = await newCustomer('0550000010'); });
  it('a pending merchant cannot sell or appear in search', async () => {
    expect((await as(m.tok).post('/v1/merchant/branches', { name: 'Main', wilaya: 'Alger', commune: 'Hydra', street: '1 rue A' })).body.code).toBe('merchant_not_approved');
    expect((await as(customer.tok).get('/v1/shop/merchants')).body).toEqual([]);
    expect((await as(m.tok).get('/v1/merchant/me')).body.status).toBe('pending');
  });
  it('only staff with the permission can decide; decisions are audited', async () => {
    expect((await as(hr).post(`/v1/admin/merchants/${m.id}/decision`, { status: 'approved', reason: 'checked docs' })).status).toBe(403);
    expect((await as(customer.tok).post(`/v1/admin/merchants/${m.id}/decision`, { status: 'approved', reason: 'x y z' })).status).toBe(403);
    const r = await as(ceo).post(`/v1/admin/merchants/${m.id}/decision`, { status: 'approved', reason: 'checked docs', commissionRate: 12.5 });
    expect(r.status).toBe(200);
    const a = (await t.db.query(`select reason, before, after from audit_events where action='merchant.approved'`)).rows[0];
    expect(a.reason).toBe('checked docs'); expect(a.before.status).toBe('pending'); expect(a.after.status).toBe('approved');
    expect((await as(ceo).post(`/v1/admin/merchants/${m.id}/decision`, { status: 'rejected', reason: 'too late' })).status).toBe(400);
  });
  it('an approved merchant needs a branch before it is searchable, then appears; suspension hides it', async () => {
    expect((await as(customer.tok).get('/v1/shop/merchants')).body).toEqual([]);
    expect((await as(m.tok).post('/v1/merchant/branches', { name: 'Main', wilaya: 'Alger', commune: 'Hydra', street: '1 rue A' })).status).toBe(201);
    const list = (await as(customer.tok).get('/v1/shop/merchants')).body;
    expect(list.map((x: any) => x.name)).toEqual(['Dar Sidi']);
    expect((await as(customer.tok).get('/v1/shop/merchants?wilaya=Oran')).body).toEqual([]);
    expect((await as(customer.tok).get('/v1/shop/merchants?category=grocery')).body).toEqual([]);
    expect((await as(customer.tok).get('/v1/shop/merchants?q=sidi')).body).toHaveLength(1);
    expect((await as(customer.tok).get('/v1/shop/merchants?q=%25')).body).toEqual([]); // "%" is literal, not a wildcard
    await as(ceo).post(`/v1/admin/merchants/${m.id}/decision`, { status: 'suspended', reason: 'complaints' });
    expect((await as(customer.tok).get('/v1/shop/merchants')).body).toEqual([]);
    await as(ceo).post(`/v1/admin/merchants/${m.id}/decision`, { status: 'approved', reason: 'resolved' });
  });
});

describe('account type isolation', () => {
  it('each account type only reaches its own surface', async () => {
    const c = await newCustomer('0550000020'); const m = await newMerchant('Iso', 'iso@m.dz', '0661000020');
    expect((await as(c.tok).get('/v1/admin/orders')).body.code).toBe('wrong_account_type');
    expect((await as(c.tok).get('/v1/merchant/products')).body.code).toBe('wrong_account_type');
    expect((await as(m.tok).get('/v1/shop/cart')).body.code).toBe('wrong_account_type');
    expect((await as(m.tok).get('/v1/admin/merchants')).body.code).toBe('wrong_account_type');
    expect((await as(hr).get('/v1/shop/cart')).body.code).toBe('wrong_account_type');
    expect((await as(hr).get('/v1/admin/merchants')).status).toBe(403); // staff without permission
    expect((await as(c.tok).get('/v1/branches')).status).toBe(403); // customers hold no staff permissions
  });
});

describe('cart, checkout and orders', () => {
  let mA: { id: string; tok: string }, mB: { id: string; tok: string };
  let pizza: string, burger: string, sizeS: string, sizeL: string, limited: string, otherShop: string, branchA: string;
  let alice: { tok: string; addressId: string }, bob: { tok: string; addressId: string };
  const checkout = (c: { tok: string; addressId: string }, key: string, extra: object = {}) =>
    as(c.tok).post('/v1/shop/orders', { addressId: c.addressId, paymentMethod: 'cod', ...extra }, { 'Idempotency-Key': key });
  const put = (c: { tok: string }, productId: string, qty: number, variantId?: string) => as(c.tok).put('/v1/shop/cart/items', { productId, variantId, qty });
  const stock = async (id: string) => (await t.db.query('select stock_qty from products where id=$1', [id])).rows[0].stock_qty as number;

  beforeAll(async () => {
    mA = await newMerchant('Shop A', 'a@m.dz', '0661000031'); mB = await newMerchant('Shop B', 'b@m.dz', '0661000032');
    for (const m of [mA, mB]) await as(ceo).post(`/v1/admin/merchants/${m.id}/decision`, { status: 'approved', reason: 'ok ok' });
    branchA = (await as(mA.tok).post('/v1/merchant/branches', { name: 'A1', wilaya: 'Alger', commune: 'Kouba', street: 's' })).body.id;
    await as(mB.tok).post('/v1/merchant/branches', { name: 'B1', wilaya: 'Oran', commune: 'Es Senia', street: 's' });
    pizza = (await as(mA.tok).post('/v1/merchant/products', { name: 'Pizza', basePrice: 800 })).body.id;
    burger = (await as(mA.tok).post('/v1/merchant/products', { name: 'Burger', basePrice: 450.5, trackStock: true, stockQty: 10 })).body.id;
    limited = (await as(mA.tok).post('/v1/merchant/products', { name: 'Last one', basePrice: 100, trackStock: true, stockQty: 1 })).body.id;
    otherShop = (await as(mB.tok).post('/v1/merchant/products', { name: 'Other', basePrice: 50 })).body.id;
    sizeS = (await as(mA.tok).post(`/v1/merchant/products/${pizza}/variants`, { name: 'S', price: 700 })).body.id;
    sizeL = (await as(mA.tok).post(`/v1/merchant/products/${pizza}/variants`, { name: 'L', price: 1000 })).body.id;
    alice = await newCustomer('0550000041'); bob = await newCustomer('0550000042');
  });

  it('product search filters by name and price and hides inactive products', async () => {
    const s = (q: string) => as(alice.tok).get(`/v1/shop/merchants/${mA.id}/products${q}`);
    expect((await s('')).body.map((p: any) => p.name).sort()).toEqual(['Burger', 'Last one', 'Pizza']);
    expect((await s('?minPrice=400&maxPrice=500')).body.map((p: any) => p.name)).toEqual(['Burger']);
    expect((await s('?q=piz')).body).toHaveLength(1);
    const tmp = (await as(mA.tok).post('/v1/merchant/products', { name: 'Hidden', basePrice: 1 })).body.id;
    await as(mA.tok).patch(`/v1/merchant/products/${tmp}`, { active: false });
    expect((await s('')).body.map((p: any) => p.name)).not.toContain('Hidden');
    expect((await as(alice.tok).get(`/v1/shop/merchants/${bob.addressId}/products`)).status).toBe(404);
  });

  it('merchants cannot edit other merchants\' products', async () => {
    expect((await as(mB.tok).patch(`/v1/merchant/products/${pizza}`, { basePrice: 1 })).status).toBe(404);
    expect((await as(mB.tok).post(`/v1/merchant/products/${pizza}/variants`, { name: 'X', price: 1 })).status).toBe(404);
  });

  it('cart rules: variant required, single merchant, qty 0 removes, price read fresh', async () => {
    expect((await put(alice, pizza, 1)).body.code).toBe('variant_required');
    expect((await put(alice, pizza, 2, sizeL)).body.subtotal).toBe('2000.00');
    expect((await put(alice, otherShop, 1)).body.code).toBe('cart_other_merchant');
    await as(mA.tok).patch(`/v1/merchant/products/${pizza}`, { name: 'Pizza' }); // unrelated edit
    expect((await put(alice, burger, 1)).body.subtotal).toBe('2450.50');
    expect((await put(alice, pizza, 0, sizeL)).body.items).toHaveLength(1);
    expect((await put(alice, burger, 100)).status).toBe(400);
    await as(alice.tok).del('/v1/shop/cart');
    expect((await as(alice.tok).get('/v1/shop/cart')).body.items).toEqual([]);
  });

  it('checkout computes totals on the server, applies settings, and rejects client-sent prices', async () => {
    await as(ceo).patch('/v1/settings/orders.delivery_fee_dzd', { value: 200, reason: 'launch fee' });
    await as(ceo).patch('/v1/settings/orders.tax_rate_percent', { value: 10, reason: 'test only' });
    await put(alice, burger, 2); await put(alice, pizza, 1, sizeS);
    const tamper = await checkout(alice, 'tamper-key-1', { total: 1, unitPrice: 1 });
    expect(tamper.status).toBe(400);
    const r = await checkout(alice, 'alice-order-1');
    expect(r.status).toBe(201);
    const o = (await as(alice.tok).get(`/v1/shop/orders/${r.body.id}`)).body;
    // subtotal 2*450.50 + 700 = 1601.00; tax 10% = 160.10; delivery 200 -> 1961.10
    expect([o.subtotal, o.delivery_fee, o.tax_total, o.total, o.status, o.type]).toEqual(['1601.00', '200.00', '160.10', '1961.10', 'pending', 'food']);
    expect(o.items.map((i: any) => i.name).sort()).toEqual(['Burger', 'Pizza - S']);
    expect(o.payment).toMatchObject({ provider: 'cod', status: 'pending', amount: '1961.10' });
    expect(o.events).toHaveLength(1);
    expect(await stock(burger)).toBe(8);
    expect((await as(alice.tok).get('/v1/shop/cart')).body.items).toEqual([]);
    await as(ceo).patch('/v1/settings/orders.delivery_fee_dzd', { value: 0, reason: 'reset' });
    await as(ceo).patch('/v1/settings/orders.tax_rate_percent', { value: 0, reason: 'reset' });
  });

  it('is idempotent: the same key never creates a second order or double-deducts stock', async () => {
    await put(bob, burger, 1);
    const a = await checkout(bob, 'bob-key-0001'); expect(a.status).toBe(201);
    const b = await checkout(bob, 'bob-key-0001'); expect(b.body.id).toBe(a.body.id);
    expect((await t.db.query(`select count(*)::int as n from orders where idempotency_key='bob-key-0001'`)).rows[0].n).toBe(1);
    expect(await stock(burger)).toBe(7);
    expect((await as(bob.tok).post('/v1/shop/orders', { addressId: bob.addressId, paymentMethod: 'cod' })).status).toBe(400); // key required
    expect((await checkout(bob, 'bob-key-0002')).body.code).toBe('cart_empty');
  });

  it('never oversells: the second buyer of the last unit is refused and the first order stays intact', async () => {
    await put(alice, limited, 1); await put(bob, limited, 1);
    expect((await checkout(alice, 'last-a-0001')).status).toBe(201);
    const r = await checkout(bob, 'last-b-0001');
    expect(r.status).toBe(409); expect(r.body.code).toBe('out_of_stock');
    expect(await stock(limited)).toBe(0);
    expect((await as(bob.tok).get('/v1/shop/cart')).body.items).toHaveLength(1); // cart kept for the customer
    expect((await as(bob.tok).get('/v1/shop/orders')).body.length).toBe(1);
    await as(bob.tok).del('/v1/shop/cart');
  });

  it('enforces address ownership, minimum order, closed branch and schedule rules', async () => {
    await put(bob, pizza, 1, sizeS);
    expect((await checkout(bob, 'bad-addr-001', { addressId: alice.addressId })).body.code).toBe('address_not_found');
    await as(ceo).patch('/v1/settings/orders.min_order_dzd', { value: 5000, reason: 'test min' });
    expect((await checkout(bob, 'min-order-001')).body.code).toBe('below_minimum_order');
    await as(ceo).patch('/v1/settings/orders.min_order_dzd', { value: 0, reason: 'reset' });
    await as(mA.tok).patch(`/v1/merchant/branches/${branchA}/accepting`, { accepting: false });
    expect((await checkout(bob, 'closed-0001')).body.code).toBe('merchant_closed');
    await as(mA.tok).patch(`/v1/merchant/branches/${branchA}/accepting`, { accepting: true });
    expect((await checkout(bob, 'past-sched-1', { scheduledFor: new Date(Date.now() - 3600_000).toISOString() })).body.code).toBe('invalid_schedule_time');
    const ok = await checkout(bob, 'future-sch-1', { scheduledFor: new Date(Date.now() + 3 * 3600_000).toISOString() });
    expect(ok.status).toBe(201);
    expect((await as(bob.tok).get(`/v1/shop/orders/${ok.body.id}`)).body.type).toBe('scheduled');
  });

  describe('order lifecycle and isolation', () => {
    let orderId: string;
    beforeAll(async () => { await put(alice, pizza, 1, sizeL); orderId = (await checkout(alice, 'lifecycle-01')).body.id; });
    it('customers and merchants only see their own orders', async () => {
      expect((await as(bob.tok).get(`/v1/shop/orders/${orderId}`)).status).toBe(404);
      expect((await as(bob.tok).post(`/v1/shop/orders/${orderId}/transition`, { to: 'cancelled' })).status).toBe(404);
      expect((await as(mB.tok).get(`/v1/merchant/orders/${orderId}`)).status).toBe(404);
      expect((await as(mB.tok).post(`/v1/merchant/orders/${orderId}/transition`, { to: 'accepted' })).status).toBe(404);
      expect((await as(mB.tok).get('/v1/merchant/orders')).body).toEqual([]);
      const own = await as(mA.tok).get(`/v1/merchant/orders/${orderId}`);
      expect(own.status).toBe(200); expect(own.body.customer_id).toBeUndefined();
    });
    it('follows the configured graph and rejects shortcuts', async () => {
      expect((await as(mA.tok).post(`/v1/merchant/orders/${orderId}/transition`, { to: 'ready' })).status).toBe(409);
      expect((await as(mA.tok).post(`/v1/merchant/orders/${orderId}/transition`, { to: 'delivered' })).status).toBe(409);
      expect((await as(alice.tok).post(`/v1/shop/orders/${orderId}/transition`, { to: 'accepted' })).status).toBe(409); // customer cannot accept own order
      expect((await as(mA.tok).post(`/v1/merchant/orders/${orderId}/transition`, { to: 'accepted' })).status).toBe(200);
      expect((await as(mA.tok).post(`/v1/merchant/orders/${orderId}/transition`, { to: 'preparing' })).status).toBe(200);
      expect((await as(alice.tok).post(`/v1/shop/orders/${orderId}/transition`, { to: 'cancelled', reason: 'changed my mind' })).status).toBe(409); // too late for the customer
      expect((await as(mA.tok).post(`/v1/merchant/orders/${orderId}/transition`, { to: 'ready' })).status).toBe(200);
      const o = (await as(alice.tok).get(`/v1/shop/orders/${orderId}`)).body;
      expect(o.events.map((e: any) => e.to_status)).toEqual(['pending', 'accepted', 'preparing', 'ready']);
    });
    it('staff cancellation needs a reason and permission; the history cannot be rewritten', async () => {
      expect((await as(hr).post(`/v1/admin/orders/${orderId}/transition`, { to: 'cancelled', reason: 'staff action' })).status).toBe(403);
      expect((await as(ceo).post(`/v1/admin/orders/${orderId}/transition`, { to: 'cancelled' })).body.code).toBe('reason_required');
      expect((await as(ceo).post(`/v1/admin/orders/${orderId}/transition`, { to: 'cancelled', reason: 'merchant out of ingredients' })).status).toBe(200);
      await expect(t.db.query(`update order_events set reason='edited'`)).rejects.toThrow(/append-only/);
      await expect(t.db.query(`delete from order_events`)).rejects.toThrow(/append-only/);
      expect((await as(ceo).get(`/v1/admin/orders/${orderId}`)).body.events.at(-1).reason).toBe('merchant out of ingredients');
    });
    it('cancelling or rejecting restores stock and voids the pending payment', async () => {
      await put(alice, burger, 3); const before = await stock(burger);
      const id = (await checkout(alice, 'restore-0001')).body.id;
      expect(await stock(burger)).toBe(before - 3);
      expect((await as(mA.tok).post(`/v1/merchant/orders/${id}/transition`, { to: 'rejected' })).body.code).toBe('reason_required');
      expect((await as(mA.tok).post(`/v1/merchant/orders/${id}/transition`, { to: 'rejected', reason: 'closing early' })).status).toBe(200);
      expect(await stock(burger)).toBe(before);
      const p = (await t.db.query(`select status from payments where order_id=$1`, [id])).rows[0];
      expect(p.status).toBe('void');
      const ev = (await t.db.query(`select to_status from payment_events where payment_id=(select id from payments where order_id=$1) order by id`, [id])).rows.map((x: any) => x.to_status);
      expect(ev).toEqual(['pending', 'void']);
    });
    it('a customer can cancel a pending order themselves', async () => {
      await put(alice, otherShop, 1).catch(() => undefined);
      await put(alice, burger, 1); const id = (await checkout(alice, 'self-cancel-1')).body.id;
      expect((await as(alice.tok).post(`/v1/shop/orders/${id}/transition`, { to: 'cancelled' })).status).toBe(200);
    });
    it('a suspended merchant can no longer act on orders', async () => {
      await put(alice, burger, 1); const id = (await checkout(alice, 'suspended-01')).body.id;
      await put(bob, burger, 1); // in the cart before the suspension
      await as(ceo).post(`/v1/admin/merchants/${mA.id}/decision`, { status: 'suspended', reason: 'investigation' });
      expect((await as(mA.tok).post(`/v1/merchant/orders/${id}/transition`, { to: 'accepted' })).status).toBe(404);
      expect((await put(alice, burger, 1)).status).toBe(404); // cannot add products of a suspended merchant
      expect((await checkout(bob, 'susp-buy-001')).body.code).toBe('merchant_unavailable');
      await as(bob.tok).del('/v1/shop/cart');
      await as(ceo).post(`/v1/admin/merchants/${mA.id}/decision`, { status: 'approved', reason: 'cleared' });
    });
  });

  it('the database itself rejects inconsistent order totals and line totals', async () => {
    const any = (await t.db.query('select * from orders limit 1')).rows[0];
    await expect(t.db.query(`update orders set total = total + 1 where id=$1`, [any.id])).rejects.toThrow(/order_total_consistent/);
    await expect(t.db.query(`update order_items set line_total = line_total + 1 where order_id=$1`, [any.id])).rejects.toThrow(/line_total_consistent/);
  });

  it('address deletion is soft: past orders keep their snapshot', async () => {
    const orders = (await as(alice.tok).get('/v1/shop/orders')).body;
    await as(alice.tok).del(`/v1/shop/addresses/${alice.addressId}`);
    expect((await as(alice.tok).get('/v1/shop/addresses')).body).toEqual([]);
    expect((await as(alice.tok).get(`/v1/shop/orders/${orders[0].id}`)).body.delivery_address.street).toBe('12 rue Didouche');
    expect((await as(bob.tok).del(`/v1/shop/addresses/${alice.addressId}`)).status).toBe(404);
  });
});
