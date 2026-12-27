import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { haversineKm, rank } from '../src/modules/logistics/dispatch.service';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (id: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: id, password: pw })).body.accessToken as string;

let ceo: string, dispatcher: string, fleetMgr: string, hr: string;
let mTok: string, mId: string, pizza: string;
const customers: { tok: string; addressId: string }[] = [];
const drivers: Record<string, { id: string; tok: string }> = {};
let seq = 0;

async function newCustomer(wilaya = 'Alger') {
  const phone = `055100${String(++seq).padStart(4, '0')}`;
  await http().post('/v1/shop/register').send({ phone, fullName: 'C' + phone, password: 'secret-pass' });
  const code = t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0];
  await http().post('/v1/shop/phone/verify').send({ phone, code });
  const tok = await login(phone, 'secret-pass');
  const addr = await as(tok).post('/v1/shop/addresses', { label: 'Home', wilaya, commune: 'X', street: '1 rue Test' });
  return { tok, addressId: addr.body.id as string };
}
async function newDriver(key: string, opts: { zoneId?: string; maxActive?: number; lat?: number; lng?: number; approve?: boolean; available?: boolean } = {}) {
  const phone = `066200${String(++seq).padStart(4, '0')}`;
  const r = await http().post('/v1/driver/register').send({ fullName: 'D ' + key, phone, password: PW, vehicleType: 'motorcycle' });
  expect(r.status).toBe(201);
  const tok = await login(phone);
  drivers[key] = { id: r.body.id, tok };
  if (opts.approve !== false) {
    expect((await as(ceo).post(`/v1/admin/drivers/${r.body.id}/decision`, { status: 'approved', reason: 'documents checked', zoneId: opts.zoneId, maxActive: opts.maxActive })).status).toBe(200);
    if (opts.lat !== undefined) await as(tok).put('/v1/driver/location', { lat: opts.lat, lng: opts.lng });
    if (opts.available !== false) await as(tok).patch('/v1/driver/availability', { availability: 'available' });
  }
  return drivers[key];
}
/** Places an order for a fresh customer and has the merchant accept it. Returns ids. */
async function acceptedOrder(wilaya = 'Alger') {
  const c = await newCustomer(wilaya); customers.push(c);
  expect((await as(c.tok).put('/v1/shop/cart/items', { productId: pizza, qty: 2 })).status).toBe(200);
  const o = await as(c.tok).post('/v1/shop/orders', { addressId: c.addressId, paymentMethod: 'cod' }, { 'Idempotency-Key': `k-${++seq}-${Date.now()}` });
  expect(o.status).toBe(201);
  expect((await as(mTok).post(`/v1/merchant/orders/${o.body.id}/transition`, { to: 'accepted' })).status).toBe(200);
  return { c, id: o.body.id as string };
}
const ready = async (id: string) => {
  await as(mTok).post(`/v1/merchant/orders/${id}/transition`, { to: 'preparing' });
  expect((await as(mTok).post(`/v1/merchant/orders/${id}/transition`, { to: 'ready' })).status).toBe(200);
};
const trackingNo = async (orderId: string) => (await t.db.query('select tracking_no from parcels where order_id=$1', [orderId])).rows[0].tracking_no as string;
const code = async (orderId: string) => (await t.db.query('select delivery_code from orders where id=$1', [orderId])).rows[0].delivery_code as string;
const assignment = async (orderId: string) => (await t.db.query(`select * from delivery_assignments where order_id=$1 order by assigned_at desc limit 1`, [orderId])).rows[0];

beforeAll(async () => {
  t = await setup();
  ceo = await login('ceo@test.dz');
  await seedUser(t.db, t.boot, 'disp@test.dz', 'dispatcher'); dispatcher = await login('disp@test.dz');
  await seedUser(t.db, t.boot, 'fleet@test.dz', 'fleet_manager'); fleetMgr = await login('fleet@test.dz');
  await seedUser(t.db, t.boot, 'hr@test.dz', 'hr'); hr = await login('hr@test.dz');
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  const m = await http().post('/v1/merchant/register').send({ businessName: 'Pizza Dz', ownerName: 'Owner', email: 'pz@m.dz', phone: '0661999999', password: PW, categoryCode: 'restaurants' });
  mId = m.body.id; mTok = await login('pz@m.dz');
  await as(ceo).post(`/v1/admin/merchants/${mId}/decision`, { status: 'approved', reason: 'ok ok' });
  await as(mTok).post('/v1/merchant/branches', { name: 'B', wilaya: 'Alger', commune: 'Hydra', street: 's', lat: 36.75, lng: 3.06 });
  expect(m.status).toBe(201);
  pizza = (await as(mTok).post('/v1/merchant/products', { name: 'Pizza', basePrice: 600 })).body.id;
  expect(pizza).toBeTruthy();
});
afterAll(async () => { await t.app.close(); });

describe('ranking helpers', () => {
  it('haversine is plausible (Alger to Oran about 350 km)', () => {
    const d = haversineKm({ lat: 36.75, lng: 3.06 }, { lat: 35.69, lng: -0.63 });
    expect(d).toBeGreaterThan(330); expect(d).toBeLessThan(380);
  });
  it('ranks zone match first, then distance, then workload, with unknown distance last', () => {
    const c = (id: string, zoneMatch: boolean, distanceKm: number | null, active: number) => ({ driverId: id, zoneMatch, distanceKm, active, vehicleType: 'motorcycle' });
    const r = rank([c('d', true, null, 0), c('c', false, 0.1, 0), c('b', true, 5, 2), c('a', true, 5, 1)]);
    expect(r.map(x => x.driverId)).toEqual(['a', 'b', 'd', 'c']);
  });
});

describe('drivers: onboarding and access', () => {
  let zoneAlger: string, zoneOran: string;
  beforeAll(async () => {
    zoneAlger = (await as(dispatcher).post('/v1/admin/zones', { name: 'Alger', wilayas: ['Alger'] })).body.id;
    zoneOran = (await as(dispatcher).post('/v1/admin/zones', { name: 'Oran', wilayas: ['Oran'] })).body.id;
    await newDriver('far', { zoneId: zoneAlger, lat: 36.9, lng: 3.4 });
    await newDriver('near', { zoneId: zoneOran, lat: 36.751, lng: 3.061 });
    // These two take part in many scenarios below; capacity itself is tested with a dedicated driver.
    await t.db.query('update drivers set max_active = 20 where user_id = any($1::uuid[])', [[drivers.far.id, drivers.near.id]]);
  });
  it('a pending driver cannot work until approved; approval needs the permission and is audited', async () => {
    const p = await newDriver('pending', { approve: false });
    expect((await as(p.tok).patch('/v1/driver/availability', { availability: 'available' })).body.code).toBe('driver_not_approved');
    expect((await as(p.tok).get('/v1/driver/assignments')).status).toBe(403);
    expect((await as(dispatcher).post(`/v1/admin/drivers/${p.id}/decision`, { status: 'approved', reason: 'trying it' })).status).toBe(403);
    expect((await as(ceo).post(`/v1/admin/drivers/${p.id}/decision`, { status: 'approved', reason: 'documents checked' })).status).toBe(200);
    const a = (await t.db.query(`select reason from audit_events where action='driver.approved' and entity_id=$1`, [p.id])).rows[0];
    expect(a.reason).toBe('documents checked');
  });
  it('account types are isolated', async () => {
    expect((await as(customers[0]?.tok ?? (await newCustomer()).tok).get('/v1/driver/assignments')).body.code).toBe('wrong_account_type');
    expect((await as(drivers.far.tok).get('/v1/admin/dispatch/board')).body.code).toBe('wrong_account_type');
    expect((await as(drivers.far.tok).get('/v1/shop/cart')).body.code).toBe('wrong_account_type');
    expect((await as(hr).get('/v1/admin/dispatch/board')).status).toBe(403);
  });
  it('rejects invalid positions', async () => {
    expect((await as(drivers.far.tok).put('/v1/driver/location', { lat: 200, lng: 0 })).status).toBe(400);
  });

  describe('Scenario A: customer order from checkout to completion', () => {
    let c: { tok: string; addressId: string }, orderId: string, asg: any, tn: string;
    it('steps 1-7: customer registers, orders, merchant accepts, a parcel with a tracking number is created', async () => {
      ({ c, id: orderId } = await acceptedOrder('Alger'));
      tn = await trackingNo(orderId);
      expect(tn).toMatch(/^MSB-[0-9A-HJKMNP-TV-Z]{10}$/);
      const o = (await as(c.tok).get(`/v1/shop/orders/${orderId}`)).body;
      expect(o.parcel).toEqual({ tracking_no: tn, status: 'created' });
      expect(o.delivery_code).toMatch(/^\d{4}$/);
    });
    it('step 8: dispatch sees it unassigned and auto-assigns; the same-zone driver wins even though farther away', async () => {
      const board = (await as(dispatcher).get('/v1/admin/dispatch/board')).body;
      expect(board.unassigned.map((x: any) => x.id)).toContain(orderId);
      const sug = (await as(dispatcher).get(`/v1/admin/dispatch/orders/${orderId}/suggestions`)).body;
      expect(sug[0].driverId).toBe(drivers.far.id); expect(sug[0].zoneMatch).toBe(true);
      const r = await as(dispatcher).post(`/v1/admin/dispatch/orders/${orderId}/assign`, {});
      expect(r.status).toBe(201); expect(r.body.driver_id).toBe(drivers.far.id); expect(r.body.mode).toBe('auto');
      expect(r.body.decision_note.ranking).toHaveLength(sug.length);
      asg = r.body;
      expect((await as(dispatcher).post(`/v1/admin/dispatch/orders/${orderId}/assign`, {})).body.code).toBe('already_assigned');
    });
    it('step 9a: the driver sees only what is needed, and other drivers cannot touch the assignment', async () => {
      const list = (await as(drivers.far.tok).get('/v1/driver/assignments')).body;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: asg.id, tracking_no: tn, pickup_wilaya: 'Alger' });
      expect(list[0].customer_id).toBeUndefined(); expect(list[0].delivery_code).toBeUndefined();
      expect((await as(drivers.near.tok).post(`/v1/driver/assignments/${asg.id}/accept`)).status).toBe(404);
      expect((await as(drivers.near.tok).post(`/v1/driver/assignments/${asg.id}/pickup`, { trackingNo: tn })).status).toBe(404);
      expect((await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/pickup`, { trackingNo: tn })).body.code).toBe('invalid_assignment_state'); // must accept first
      expect((await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/accept`)).status).toBe(200);
    });
    it('step 9b: pickup needs a ready order and the right parcel scan', async () => {
      expect((await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/pickup`, { trackingNo: tn })).body.code).toBe('order_not_ready');
      await ready(orderId);
      expect((await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/pickup`, { trackingNo: 'MSB-WRONGWRONG' })).body.code).toBe('wrong_parcel');
      expect((await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/pickup`, { trackingNo: tn.toLowerCase(), lat: 36.75, lng: 3.06 })).status).toBe(200);
      expect((await as(c.tok).get(`/v1/shop/orders/${orderId}`)).body.status).toBe('out_for_delivery');
    });
    it('step 10: delivery needs the customer code; wrong codes are counted', async () => {
      const bad = await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/deliver`, { code: (await code(orderId)) === '0000' ? '1111' : '0000' });
      expect(bad.body.code).toBe('invalid_delivery_code');
      expect((await assignment(orderId)).code_attempts).toBe(1);
      expect((await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/deliver`, { code: 'abcd' })).status).toBe(400);
      const ok = await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/deliver`, { code: await code(orderId), lat: 36.76, lng: 3.07 });
      expect(ok.status).toBe(200); expect(ok.body.status).toBe('delivered');
    });
    it('steps 11-13: the order is completed and the payment and cash records are updated', async () => {
      const o = (await as(c.tok).get(`/v1/shop/orders/${orderId}`)).body;
      expect(o.status).toBe('completed');
      expect(o.payment).toMatchObject({ provider: 'cod', status: 'collected', amount: '1200.00' });
      expect(o.events.map((e: any) => e.to_status)).toEqual(['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'completed']);
      expect(o.tracking.map((e: any) => e.status)).toEqual(['created', 'assigned', 'driver_accepted', 'picked_up', 'delivered']);
      expect(o.parcel.status).toBe('delivered');
      const col = (await t.db.query('select amount::text, settled_at from cod_collections where order_id=$1', [orderId])).rows;
      expect(col).toEqual([{ amount: '1200.00', settled_at: null }]);
      expect((await as(drivers.far.tok).get('/v1/driver/cash')).body).toEqual({ unsettled: '1200.00', deliveries: 1 });
      const pe = (await t.db.query(`select to_status from payment_events where payment_id=(select id from payments where order_id=$1) order by id`, [orderId])).rows.map((x: any) => x.to_status);
      expect(pe).toEqual(['pending', 'collected']);
      expect((await as(drivers.far.tok).post(`/v1/driver/assignments/${asg.id}/deliver`, { code: await code(orderId) })).body.code).toBe('invalid_assignment_state'); // no double collection
    });
    it('step 15: the customer can review once, and the rating shows in marketplace search', async () => {
      expect((await as(c.tok).post(`/v1/shop/orders/${orderId}/review`, { rating: 6 })).status).toBe(400);
      expect((await as(c.tok).post(`/v1/shop/orders/${orderId}/review`, { rating: 5, comment: 'fast' })).status).toBe(201);
      expect((await as(c.tok).post(`/v1/shop/orders/${orderId}/review`, { rating: 1 })).body.code).toBe('already_reviewed');
      const list = (await as(c.tok).get('/v1/shop/merchants')).body;
      expect(list[0]).toMatchObject({ avg_rating: 5, review_count: 1 });
    });
    it('step 16: staff can read the full history; the delivery code stays private to the customer', async () => {
      const staff = (await as(ceo).get(`/v1/admin/orders/${orderId}`)).body;
      expect(staff.events).toHaveLength(7); expect(staff.tracking).toHaveLength(5); expect(staff.delivery_code).toBeUndefined();
      const merch = (await as(mTok).get(`/v1/merchant/orders/${orderId}`)).body;
      expect(merch.delivery_code).toBeUndefined(); expect(merch.customer_id).toBeUndefined();
      expect((await as(c.tok).get(`/v1/shop/orders/${orderId}`)).body.delivery_code).toBeTruthy();
    });
    it('public tracking shows statuses only, without personal data', async () => {
      const r = await http().get(`/v1/track/${tn}`);
      expect(r.status).toBe(200);
      expect(Object.keys(r.body).sort()).toEqual(['events', 'status', 'trackingNo']);
      expect(Object.keys(r.body.events[0]).sort()).toEqual(['created_at', 'status']);
      expect((await http().get('/v1/track/MSB-0000000000')).status).toBe(404);
    });
  });

  describe('dispatch rules', () => {
    it('manual choice of a non-suggested driver needs a recorded reason', async () => {
      const { id } = await acceptedOrder('Alger');
      const noReason = await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.near.id });
      expect(noReason.body.code).toBe('override_reason_required');
      const ok = await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.near.id, reason: 'merchant asked for this rider' });
      expect(ok.status).toBe(201); expect(ok.body.mode).toBe('manual'); expect(ok.body.override_reason).toBe('merchant asked for this rider');
      await as(dispatcher).post(`/v1/admin/dispatch/assignments/${ok.body.id}/cancel`, { reason: 'cleanup test' });
    });
    it('only eligible drivers can be assigned: offline, suspended, unapproved, or at capacity are refused', async () => {
      const off = await newDriver('offline', { available: false });
      const sus = await newDriver('suspended');
      await as(ceo).post(`/v1/admin/drivers/${sus.id}/decision`, { status: 'suspended', reason: 'complaint' });
      const un = await newDriver('unapproved', { approve: false });
      const cap = await newDriver('capacity', { maxActive: 1, lat: 36.75, lng: 3.06 });
      const o1 = await acceptedOrder(), o2 = await acceptedOrder();
      for (const d of [off, sus, un]) expect((await as(dispatcher).post(`/v1/admin/dispatch/orders/${o1.id}/assign`, { driverId: d.id, reason: 'forcing it' })).body.code).toBe('driver_not_eligible');
      const a1 = await as(dispatcher).post(`/v1/admin/dispatch/orders/${o1.id}/assign`, { driverId: cap.id, reason: 'nearest free' });
      expect(a1.status).toBe(201);
      expect((await as(dispatcher).post(`/v1/admin/dispatch/orders/${o2.id}/assign`, { driverId: cap.id, reason: 'again' })).body.code).toBe('driver_not_eligible');
      expect((await as(sus.tok).get('/v1/driver/assignments')).status).toBe(401); // suspended drivers lose access at once (their sign-in is ended)
      await as(dispatcher).post(`/v1/admin/dispatch/assignments/${a1.body.id}/cancel`, { reason: 'cleanup test' });
      await as(dispatcher).post(`/v1/admin/dispatch/orders/${o2.id}/assign`, { driverId: drivers.near.id, reason: 'cleanup' }); // keep o2 busy
    });
    it('a pending order cannot be assigned', async () => {
      const c = await newCustomer(); await as(c.tok).put('/v1/shop/cart/items', { productId: pizza, qty: 1 });
      const o = await as(c.tok).post('/v1/shop/orders', { addressId: c.addressId, paymentMethod: 'cod' }, { 'Idempotency-Key': 'pending-assign-1' });
      expect((await as(dispatcher).post(`/v1/admin/dispatch/orders/${o.body.id}/assign`, {})).body.code).toBe('order_not_assignable');
    });
    it('the driver fee is a snapshot of the setting at assignment time', async () => {
      await as(ceo).patch('/v1/settings/logistics.driver_fee_dzd', { value: 150, reason: 'policy test' });
      const { id } = await acceptedOrder();
      const a = await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.far.id, reason: 'test override' });
      await as(ceo).patch('/v1/settings/logistics.driver_fee_dzd', { value: 0, reason: 'reset' });
      expect((await assignment(id)).driver_fee).toBe('150.00'); expect(a.status).toBe(201);
      await as(dispatcher).post(`/v1/admin/dispatch/assignments/${a.body.id}/cancel`, { reason: 'cleanup test' });
    });
    it('a declined delivery returns to the unassigned list and can be reassigned', async () => {
      const { id } = await acceptedOrder();
      const a = await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, {});
      const driver = Object.values(drivers).find(d => d.id === a.body.driver_id)!;
      expect((await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/decline`, { reason: '' })).status).toBe(400);
      expect((await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/decline`, { reason: 'motorbike broke down' })).status).toBe(200);
      expect((await as(dispatcher).get('/v1/admin/dispatch/board')).body.unassigned.map((x: any) => x.id)).toContain(id);
      expect((await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, {})).status).toBe(201);
    });
    it('staff can unassign before pickup (with a reason) but not after', async () => {
      const { id } = await acceptedOrder(); await ready(id);
      const a = (await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.far.id, reason: 'x y z' })).body;
      const drv = drivers.far.tok;
      await as(drv).post(`/v1/driver/assignments/${a.id}/accept`);
      expect((await as(dispatcher).post(`/v1/admin/dispatch/assignments/${a.id}/cancel`, { reason: '' })).status).toBe(400);
      await as(drv).post(`/v1/driver/assignments/${a.id}/pickup`, { trackingNo: await trackingNo(id) });
      expect((await as(dispatcher).post(`/v1/admin/dispatch/assignments/${a.id}/cancel`, { reason: 'too late' })).body.code).toBe('assignment_not_cancellable');
    });
    it('delayed deliveries show up on the board', async () => {
      const { id } = await acceptedOrder();
      await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.far.id, reason: 'delay test' });
      await t.db.query(`update delivery_assignments set assigned_at = now() - interval '2 hours' where order_id=$1`, [id]);
      const d = (await as(dispatcher).get('/v1/admin/dispatch/board')).body.delayed;
      expect(d.find((x: any) => x.order_no && x.kind === 'pickup_delay')).toBeTruthy();
    });
  });

  describe('failed deliveries, cancellations and code lockout', () => {
    async function pickedUp() {
      const { c, id } = await acceptedOrder(); await ready(id);
      const a = (await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.near.id, reason: 'test override' })).body;
      await as(drivers.near.tok).post(`/v1/driver/assignments/${a.id}/accept`);
      await as(drivers.near.tok).post(`/v1/driver/assignments/${a.id}/pickup`, { trackingNo: await trackingNo(id) });
      return { c, id, a };
    }
    it('five wrong codes lock delivery, even for the right code', async () => {
      const { id, a } = await pickedUp();
      const real = await code(id); const wrong = real === '0000' ? '1111' : '0000';
      for (let i = 0; i < 5; i++) expect((await as(drivers.near.tok).post(`/v1/driver/assignments/${a.id}/deliver`, { code: wrong })).body.code).toBe('invalid_delivery_code');
      expect((await as(drivers.near.tok).post(`/v1/driver/assignments/${a.id}/deliver`, { code: real })).body.code).toBe('delivery_code_locked');
      expect((await t.db.query('select status from payments where order_id=$1', [id])).rows[0].status).toBe('pending');
      await as(drivers.near.tok).post(`/v1/driver/assignments/${a.id}/fail`, { reason: 'customer unreachable' });
    });
    it('a failed delivery collects no cash, needs a reason, and staff decide what happens next', async () => {
      const { c, id, a } = await pickedUp();
      expect((await as(drivers.near.tok).post(`/v1/driver/assignments/${a.id}/fail`, { reason: 'x' })).status).toBe(400);
      expect((await as(drivers.near.tok).post(`/v1/driver/assignments/${a.id}/fail`, { reason: 'nobody at the address' })).status).toBe(200);
      const o = (await as(c.tok).get(`/v1/shop/orders/${id}`)).body;
      expect(o.status).toBe('delivery_failed'); expect(o.payment.status).toBe('pending'); expect(o.parcel.status).toBe('failed');
      expect((await t.db.query('select 1 from cod_collections where order_id=$1', [id])).rowCount).toBe(0);
      expect((await as(dispatcher).get('/v1/admin/dispatch/board')).body.failed.map((x: any) => x.id)).toContain(id);
      expect((await as(ceo).post(`/v1/admin/orders/${id}/transition`, { to: 'ready' })).body.code).toBe('reason_required');
      expect((await as(ceo).post(`/v1/admin/orders/${id}/transition`, { to: 'ready', reason: 'customer asked to retry' })).status).toBe(200);
      expect((await as(dispatcher).get(`/v1/admin/dispatch/orders/${id}/suggestions`)).status).toBe(200);
      expect((await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.near.id, reason: 'retry' })).status).toBe(201);
      const t2 = (await as(c.tok).get(`/v1/shop/orders/${id}`)).body.tracking.map((e: any) => e.status);
      expect(t2).toContain('returned_to_merchant');
    });
    it('cancelling an assigned order cancels the assignment and parcel and frees the driver', async () => {
      const { id } = await acceptedOrder();
      const a = (await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.far.id, reason: 'x y z' })).body;
      expect((await as(ceo).post(`/v1/admin/orders/${id}/transition`, { to: 'cancelled', reason: 'merchant closed' })).status).toBe(200);
      expect((await assignment(id)).status).toBe('cancelled');
      expect((await t.db.query('select status from parcels where order_id=$1', [id])).rows[0].status).toBe('cancelled');
      expect((await as(drivers.far.tok).get('/v1/driver/assignments')).body.map((x: any) => x.id)).not.toContain(a.id);
    });
  });

  describe('database guarantees', () => {
    it('allows only one active assignment per order and keeps tracking history immutable', async () => {
      const { id } = await acceptedOrder();
      const a = (await as(dispatcher).post(`/v1/admin/dispatch/orders/${id}/assign`, { driverId: drivers.far.id, reason: 'x y z' })).body;
      const p = (await t.db.query('select id from parcels where order_id=$1', [id])).rows[0];
      await expect(t.db.query(`insert into delivery_assignments(order_id,parcel_id,driver_id,mode) values ($1,$2,$3,'manual')`, [id, p.id, drivers.near.id])).rejects.toThrow(/one_active_assignment_per_order/);
      await expect(t.db.query(`update tracking_events set note='x'`)).rejects.toThrow(/append-only/);
      await expect(t.db.query(`delete from tracking_events`)).rejects.toThrow(/append-only/);
      await expect(t.db.query(`insert into parcels(order_id,tracking_no) select order_id, 'MSB-DUPLICATE0' from parcels limit 1`)).rejects.toThrow();
      await as(dispatcher).post(`/v1/admin/dispatch/assignments/${a.id}/cancel`, { reason: 'cleanup test' });
    });
  });
});

describe('fleet', () => {
  let v1: string, v2: string;
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  it('creates vehicles with unique plates; only fleet managers can manage', async () => {
    const r = await as(fleetMgr).post('/v1/admin/vehicles', { type: 'motorcycle', plate: '12345-116-16', makeModel: 'Yamaha' });
    expect(r.status).toBe(201); v1 = r.body.id;
    expect((await as(fleetMgr).post('/v1/admin/vehicles', { type: 'car', plate: '12345-116-16' })).body.code).toBe('duplicate_plate');
    v2 = (await as(fleetMgr).post('/v1/admin/vehicles', { type: 'van', plate: '99999-117-31' })).body.id;
    expect((await as(dispatcher).post('/v1/admin/vehicles', { type: 'car', plate: 'ZZZ' })).status).toBe(403);
    expect((await as(hr).get('/v1/admin/fleet/expiring')).status).toBe(403);
  });
  it('flags expired and soon-to-expire documents, ignoring renewed ones and far-off dates', async () => {
    const doc = (id: string, kind: string, off: number) => as(fleetMgr).post(`/v1/admin/vehicles/${id}/documents`, { kind, number: 'N' + off, expiresOn: day(off) });
    await doc(v1, 'insurance', -5); await doc(v1, 'inspection', 10); await doc(v1, 'permit', 200);
    await doc(v2, 'insurance', -30); await doc(v2, 'insurance', 300); // renewed: the old expired one must not alert
    const list = (await as(fleetMgr).get('/v1/admin/fleet/expiring?days=30')).body;
    expect(list.map((x: any) => [x.kind, x.expired]).sort()).toEqual([['inspection', false], ['insurance', true]]);
    expect(list.every((x: any) => x.vehicle_id === v1)).toBe(true);
  });
  it('assigns one driver per vehicle at a time, releases, and totals costs by kind', async () => {
    expect((await as(fleetMgr).post(`/v1/admin/vehicles/${v1}/assign`, { driverId: drivers.far.id })).status).toBe(201);
    expect((await as(fleetMgr).post(`/v1/admin/vehicles/${v2}/assign`, { driverId: drivers.far.id })).body.code).toBe('vehicle_or_driver_already_assigned');
    expect((await as(fleetMgr).post(`/v1/admin/vehicles/${v1}/assign`, { driverId: drivers.near.id })).body.code).toBe('vehicle_or_driver_already_assigned');
    expect((await as(fleetMgr).post(`/v1/admin/vehicles/${v1}/release`)).status).toBe(204);
    expect((await as(fleetMgr).post(`/v1/admin/vehicles/${v2}/assign`, { driverId: drivers.far.id })).status).toBe(201);
    await as(fleetMgr).post(`/v1/admin/vehicles/${v1}/maintenance`, { kind: 'fuel', cost: 2000.5, odometerKm: 1200 });
    await as(fleetMgr).post(`/v1/admin/vehicles/${v1}/maintenance`, { kind: 'fuel', cost: 1000 });
    await as(fleetMgr).post(`/v1/admin/vehicles/${v1}/maintenance`, { kind: 'repair', cost: 5000, odometerKm: 900 });
    const c = (await as(fleetMgr).get(`/v1/admin/vehicles/${v1}/costs`)).body;
    expect(c.byKind).toEqual([{ kind: 'fuel', records: 2, total: '3000.50' }, { kind: 'repair', records: 1, total: '5000.00' }]);
    expect(c.total).toBe('8000.50');
    expect((await t.db.query('select mileage_km from vehicles where id=$1', [v1])).rows[0].mileage_km).toBe(1200); // mileage never goes backwards
  });
});
