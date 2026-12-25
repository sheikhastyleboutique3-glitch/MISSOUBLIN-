import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { segmentsFor, Rules, Stats } from '../src/modules/crm/crm.service';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (id: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: id, password: pw })).body.accessToken as string;
const S = '/v1/admin/support', C = '/v1/admin/crm';

let ceo: string, ceo2: string, agent1: string, agent2: string, sup: string, hr: string;
let agent1Id: string, agent2Id: string, hrId: string;
let mTok: string, mId: string, cheap: string, pricey: string;
let seq = 0;
async function newCustomer(lang = 'dz') {
  const phone = `055300${String(++seq).padStart(4, '0')}`;
  await http().post('/v1/shop/register').send({ phone, fullName: 'Cust' + phone, password: 'secret-pass', language: lang });
  await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0] });
  const tok = await login(phone, 'secret-pass');
  const addressId = (await as(tok).post('/v1/shop/addresses', { label: 'H', wilaya: 'Alger', commune: 'X', street: 's' })).body.id;
  const id = (await as(tok).get('/v1/shop/me')).body.id as string;
  return { tok, addressId, id };
}
type Cust = Awaited<ReturnType<typeof newCustomer>>;
/** A real order via checkout. `done` fast-forwards it to completed with cash collected (the delivery flow itself is tested elsewhere). */
async function order(c: Cust, product: string, done: boolean) {
  await as(c.tok).put('/v1/shop/cart/items', { productId: product, qty: 2 });
  const o = await as(c.tok).post('/v1/shop/orders', { addressId: c.addressId, paymentMethod: 'cod' }, { 'Idempotency-Key': `sup-${++seq}-${Date.now()}` });
  expect(o.status).toBe(201);
  if (done) {
    await t.db.query(`update orders set status='completed' where id=$1`, [o.body.id]);
    await t.db.query(`update payments set status='collected' where order_id=$1`, [o.body.id]);
  }
  return o.body.id as string;
}
const ticket = (c: { tok: string }, b: object = {}) => as(c.tok).post('/v1/shop/tickets', { category: 'order_problem', subject: 'Problem', description: 'Something went wrong', ...b });
const approve = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });

beforeAll(async () => {
  t = await setup();
  ceo = await login('ceo@test.dz');
  agent1Id = await seedUser(t.db, t.boot, 'agent1@test.dz', 'support_agent'); agent1 = await login('agent1@test.dz');
  agent2Id = await seedUser(t.db, t.boot, 'agent2@test.dz', 'support_agent'); agent2 = await login('agent2@test.dz');
  await seedUser(t.db, t.boot, 'sup@test.dz', 'support_supervisor'); sup = await login('sup@test.dz');
  hrId = await seedUser(t.db, t.boot, 'hr@test.dz', 'hr'); hr = await login('hr@test.dz');
  await seedUser(t.db, t.boot, 'ceo2@test.dz', 'ceo'); ceo2 = await login('ceo2@test.dz');
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  const m = await http().post('/v1/merchant/register').send({ businessName: 'Shop', ownerName: 'Owner', email: 'sh@m.dz', phone: '0661888888', password: PW, categoryCode: 'restaurants' });
  mId = m.body.id; mTok = await login('sh@m.dz');
  await as(ceo).post(`/v1/admin/merchants/${mId}/decision`, { status: 'approved', reason: 'ok ok' });
  await as(mTok).post('/v1/merchant/branches', { name: 'B', wilaya: 'Alger', commune: 'H', street: 's' });
  cheap = (await as(mTok).post('/v1/merchant/products', { name: 'Cheap', basePrice: 600 })).body.id;
  pricey = (await as(mTok).post('/v1/merchant/products', { name: 'Pricey', basePrice: 8000 })).body.id;
});
afterAll(async () => { await t.app.close(); });

describe('segment rules (pure)', () => {
  const rules: Rules = { newDays: 14, activeDays: 30, inactiveDays: 90, vipOrders: 10, highValue: 50000, complaints: 3 };
  const now = new Date('2026-06-01T00:00:00Z'); const ago = (d: number) => new Date(now.getTime() - d * 86400000);
  const st = (o: Partial<Stats>): Stats => ({ createdAt: ago(200), completedOrders: 0, totalSpent: 0, lastOrderAt: null, complaints90d: 0, ...o });
  it.each([
    ['brand new', st({ createdAt: ago(3) }), ['new']],
    ['recent buyer', st({ completedOrders: 3, lastOrderAt: ago(5) }), ['active']],
    ['drifting regular', st({ completedOrders: 4, lastOrderAt: ago(50) }), ['at_risk']],
    ['one-time buyer gone quiet (not at risk)', st({ completedOrders: 1, lastOrderAt: ago(50) }), []],
    ['lapsed', st({ completedOrders: 4, lastOrderAt: ago(120) }), ['inactive']],
    ['never ordered, old account', st({}), ['inactive']],
    ['vip and high value', st({ completedOrders: 12, totalSpent: 90000, lastOrderAt: ago(2) }), ['active', 'vip', 'high_value']],
    ['complainer', st({ completedOrders: 1, lastOrderAt: ago(10), complaints90d: 3 }), ['active', 'frequent_complaints']],
  ])('%s', (_n, s, expected) => { expect(segmentsFor(s, rules, now)).toEqual(expected); });
});

describe('opening tickets', () => {
  let alice: Cust, bob: Cust;
  beforeAll(async () => { alice = await newCustomer('dz'); bob = await newCustomer('fr'); });
  it('a customer opens a ticket about their own order only', async () => {
    const o = await order(alice, cheap, false);
    const ok = await ticket(alice, { orderId: o, category: 'delivery_delay' });
    expect(ok.status).toBe(201); expect(ok.body.ticket_no).toMatch(/^TCK-\d{8}$/); expect(ok.body.status).toBe('new'); expect(ok.body.created_by).toBeUndefined();
    expect((await ticket(bob, { orderId: o })).status).toBe(404);
    expect((await ticket(alice, { category: 'bogus' })).status).toBe(400);
    expect((await ticket(alice, { description: 'no' })).status).toBe(400);
  });
  it('requesters only see their own tickets', async () => {
    const mine = await ticket(alice); const list = (await as(bob.tok).get('/v1/shop/tickets')).body;
    expect(list.map((x: any) => x.id)).not.toContain(mine.body.id);
    expect((await as(bob.tok).get(`/v1/shop/tickets/${mine.body.id}`)).status).toBe(404);
    expect((await as(bob.tok).post(`/v1/shop/tickets/${mine.body.id}/comments`, { body: 'hi' })).status).toBe(404);
  });
  it('merchants and drivers can open tickets, but only about their own orders', async () => {
    const o = await order(alice, cheap, false);
    expect((await as(mTok).post('/v1/merchant/tickets', { category: 'payment', subject: 'Settlement', description: 'Question on settlement' })).status).toBe(201);
    expect((await as(mTok).post('/v1/merchant/tickets', { category: 'order_problem', subject: 'Order', description: 'Customer unreachable', orderId: o })).status).toBe(201);
    const otherShop = await http().post('/v1/merchant/register').send({ businessName: 'Other', ownerName: 'Owner', email: 'ot@m.dz', phone: '0661777777', password: PW });
    expect(otherShop.status).toBe(201);
    const ot = await login('ot@m.dz');
    expect((await as(ot).post('/v1/merchant/tickets', { category: 'order_problem', subject: 'Order', description: 'Not my order', orderId: o })).status).toBe(404);
    const d = await http().post('/v1/driver/register').send({ fullName: 'Driver One', phone: '0662555555', password: PW, vehicleType: 'motorcycle' });
    const dt = await login('0662555555');
    expect(d.status).toBe(201);
    expect((await as(dt).post('/v1/driver/tickets', { category: 'order_problem', subject: 'Order', description: 'Not assigned to me', orderId: o })).status).toBe(404);
    expect((await as(dt).post('/v1/driver/tickets', { category: 'technical_issue', subject: 'App', description: 'App crashes on start' })).status).toBe(201);
  });
  it('staff can open a ticket on behalf of a customer (phone channel)', async () => {
    const r = await as(agent1).post(`${S}/tickets`, { requesterId: alice.id, category: 'payment', subject: 'Call', description: 'Customer phoned about a charge', channel: 'phone' });
    expect(r.status).toBe(201); expect(r.body.channel).toBe('phone');
    expect((await as(hr).post(`${S}/tickets`, { requesterId: alice.id, category: 'payment', subject: 'x y z', description: 'no permission here' })).status).toBe(403);
  });
});

describe('working a ticket', () => {
  let alice: Cust, id: string;
  beforeAll(async () => { alice = await newCustomer('dz'); id = (await ticket(alice, { category: 'damaged_goods', subject: 'Broken', description: 'Item arrived broken' })).body.id; });
  it('needs a claim first; only one agent can take it; others cannot work it', async () => {
    expect((await as(agent1).post(`${S}/tickets/${id}/comments`, { body: 'Hello' })).body.code).toBe('claim_first');
    expect((await as(agent1).post(`${S}/tickets/${id}/claim`)).body.status).toBe('assigned');
    expect((await as(agent2).post(`${S}/tickets/${id}/claim`)).body.code).toBe('ticket_taken');
    expect((await as(agent2).post(`${S}/tickets/${id}/comments`, { body: 'Hello' })).body.code).toBe('ticket_not_yours');
    expect((await as(agent2).post(`${S}/tickets/${id}/status`, { status: 'resolved', note: 'not mine to resolve' })).status).toBe(403);
    expect((await as(hr).post(`${S}/tickets/${id}/claim`)).status).toBe(403);
    expect((await as(alice.tok).get(`${S}/tickets`)).body.code).toBe('wrong_account_type');
  });
  it('an internal note is invisible to the customer and does not count as the first response', async () => {
    expect((await as(agent1).post(`${S}/tickets/${id}/comments`, { body: 'Check courier history', internal: true })).status).toBe(201);
    expect((await t.db.query('select first_response_at from tickets where id=$1', [id])).rows[0].first_response_at).toBeNull();
    const own = (await as(alice.tok).get(`/v1/shop/tickets/${id}`)).body;
    expect(own.comments).toEqual([]); expect(own.assignee_id).toBeUndefined();
    expect((await as(agent1).get(`${S}/tickets/${id}`)).body.comments).toHaveLength(1);
  });
  it('the first public reply sets the response time, moves the ticket on, and notifies the customer in their language', async () => {
    expect((await as(agent1).post(`${S}/tickets/${id}/comments`, { body: 'Sorry about this, we are checking.' })).status).toBe(201);
    const row = (await t.db.query('select status, first_response_at from tickets where id=$1', [id])).rows[0];
    expect(row.status).toBe('in_progress'); expect(row.first_response_at).not.toBeNull();
    const n = (await as(alice.tok).get('/v1/notifications?unread=true')).body;
    expect(n).toHaveLength(1); expect(n[0].text).toMatch(/^ردّ جديد على التذكرة تاعك TCK-/); // Darija for this customer
    expect((await as(alice.tok).post('/v1/notifications/read-all')).status).toBe(204);
    expect((await as(alice.tok).get('/v1/notifications?unread=true')).body).toEqual([]);
  });
  it('waiting for the customer returns to in progress when they reply', async () => {
    expect((await as(agent1).post(`${S}/tickets/${id}/status`, { status: 'waiting_customer' })).body.status).toBe('waiting_customer');
    expect((await as(alice.tok).post(`/v1/shop/tickets/${id}/comments`, { body: 'Here is the photo description: cracked lid' })).status).toBe(201);
    expect((await t.db.query('select status from tickets where id=$1', [id])).rows[0].status).toBe('in_progress');
  });
  it('escalation needs a reason and raises priority; a supervisor can take over via assignment', async () => {
    expect((await as(agent1).post(`${S}/tickets/${id}/status`, { status: 'escalated' })).body.code).toBe('reason_required');
    const e = await as(agent1).post(`${S}/tickets/${id}/status`, { status: 'escalated', note: 'Needs refund beyond my authority' });
    expect(e.body).toMatchObject({ status: 'escalated', priority: 'high' });
    expect((await as(agent1).post(`${S}/tickets/${id}/assign`, { assigneeId: agent2Id })).status).toBe(403); // agents cannot assign
    expect((await as(sup).post(`${S}/tickets/${id}/assign`, { assigneeId: hrId })).body.code).toBe('assignee_not_agent');
    expect((await as(sup).post(`${S}/tickets/${id}/assign`, { assigneeId: alice.id })).body.code).toBe('assignee_not_agent');
    const a = await as(sup).post(`${S}/tickets/${id}/assign`, { assigneeId: agent2Id, reason: 'agent2 handles damaged goods' });
    expect(a.body).toMatchObject({ status: 'assigned', assignee_id: agent2Id });
    expect((await as(agent1).post(`${S}/tickets/${id}/comments`, { body: 'still me?' })).body.code).toBe('ticket_not_yours');
  });
  it('resolving needs a resolution; closing is a supervisor action only after resolution; closed tickets stay closed', async () => {
    expect((await as(agent2).post(`${S}/tickets/${id}/status`, { status: 'resolved' })).body.code).toBe('resolution_required');
    await as(agent2).post(`${S}/tickets/${id}/status`, { status: 'in_progress' });
    expect((await as(agent2).post(`${S}/tickets/${id}/status`, { status: 'resolved', note: 'Replacement sent' })).body.status).toBe('resolved');
    expect((await as(alice.tok).get('/v1/notifications?unread=true')).body.some((x: any) => x.kind === 'ticket_resolved')).toBe(true);
    expect((await as(agent2).post(`${S}/tickets/${id}/status`, { status: 'closed' })).status).toBe(403);
    expect((await as(sup).post(`${S}/tickets/${id}/status`, { status: 'closed' })).body.status).toBe('closed');
    expect((await as(alice.tok).post(`/v1/shop/tickets/${id}/comments`, { body: 'one more thing' })).body.code).toBe('ticket_closed');
    expect((await as(sup).post(`${S}/tickets/${id}/status`, { status: 'in_progress' })).body.code).toBe('invalid_ticket_transition');
  });
  it('satisfaction can be given once, only after resolution', async () => {
    const fresh = (await ticket(alice)).body.id;
    expect((await as(alice.tok).post(`/v1/shop/tickets/${fresh}/rating`, { rating: 5 })).body.code).toBe('ticket_not_resolved');
    expect((await as(alice.tok).post(`/v1/shop/tickets/${id}/rating`, { rating: 6 })).status).toBe(400);
    expect((await as(alice.tok).post(`/v1/shop/tickets/${id}/rating`, { rating: 4, comment: 'ok' })).status).toBe(201);
    expect((await as(alice.tok).post(`/v1/shop/tickets/${id}/rating`, { rating: 5 })).body.code).toBe('already_rated');
  });
  it('a customer reply reopens a resolved ticket only inside the reopen window', async () => {
    const tid = (await ticket(alice)).body.id;
    await as(agent1).post(`${S}/tickets/${tid}/claim`);
    await as(agent1).post(`${S}/tickets/${tid}/status`, { status: 'resolved', note: 'Explained the policy' });
    expect((await as(alice.tok).post(`/v1/shop/tickets/${tid}/comments`, { body: 'Still not working' })).status).toBe(201);
    expect((await t.db.query('select status from tickets where id=$1', [tid])).rows[0].status).toBe('in_progress');
    await as(agent1).post(`${S}/tickets/${tid}/status`, { status: 'resolved', note: 'Fixed for real' });
    await t.db.query(`update tickets set resolved_at = now() - interval '8 days' where id=$1`, [tid]);
    expect((await as(alice.tok).post(`/v1/shop/tickets/${tid}/comments`, { body: 'Late reply' })).body.code).toBe('ticket_closed');
  });
  it('history is append-only and requesters cannot write internal notes even with direct SQL', async () => {
    await expect(t.db.query(`update ticket_events set note='x'`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`delete from ticket_comments`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`insert into ticket_comments(ticket_id,author_id,author_kind,internal,body) values ($1,$2,'requester',true,'x')`, [id, alice.id])).rejects.toThrow(/internal_only_staff/);
  });
});

describe('refund decisions', () => {
  let alice: Cust;
  beforeAll(async () => { alice = await newCustomer('fr'); });
  async function ticketFor(orderId: string | null, assignTo = agent1) {
    const tid = (await ticket(alice, orderId ? { orderId, category: 'refund' } : { category: 'refund' })).body.id;
    await as(assignTo).post(`${S}/tickets/${tid}/claim`); return tid as string;
  }
  it('checks the order, the payment and the amount before asking for approval', async () => {
    const paid = await order(alice, cheap, true);        // total 1200, collected
    const unpaid = await order(alice, cheap, false);     // cash never collected
    const noOrder = await ticketFor(null);
    expect((await as(agent1).post(`${S}/tickets/${noOrder}/refund`, { amount: 100, reason: 'no order here' })).body.code).toBe('ticket_has_no_order');
    const tu = await ticketFor(unpaid);
    expect((await as(agent1).post(`${S}/tickets/${tu}/refund`, { amount: 100, reason: 'never paid' })).body.code).toBe('nothing_to_refund');
    const tp = await ticketFor(paid);
    expect((await as(agent1).post(`${S}/tickets/${tp}/refund`, { amount: 1300, reason: 'too much' })).body.code).toBe('refund_exceeds_order');
    expect((await as(hr).post(`${S}/tickets/${tp}/refund`, { amount: 100, reason: 'no permission' })).status).toBe(403);
    const ok = await as(agent1).post(`${S}/tickets/${tp}/refund`, { amount: 1000, reason: 'Item damaged on arrival' });
    expect(ok.status).toBe(201);
    expect((await as(agent1).post(`${S}/tickets/${tp}/refund`, { amount: 300, reason: 'second request' })).body.code).toBe('refund_exceeds_order'); // 1000 pending + 300 > 1200
  });
  it('a small refund needs one approver who is not the requester; nothing is paid out', async () => {
    const o = await order(alice, cheap, true); const tid = await ticketFor(o);
    const r = await as(agent1).post(`${S}/tickets/${tid}/refund`, { amount: 500, reason: 'Missing item' });
    expect((await approve(agent1, r.body.approvalId)).status).toBe(403);
    expect((await approve(sup, r.body.approvalId)).body.status).toBe('approved');
    expect((await t.db.query('select status from refund_requests where id=$1', [r.body.refundId])).rows[0].status).toBe('approved');
    expect((await t.db.query('select status from payments where order_id=$1', [o])).rows[0].status).toBe('collected'); // decision only; payout is the finance module's job
    const n = (await as(alice.tok).get('/v1/notifications')).body.find((x: any) => x.kind === 'refund_approved');
    expect(n.text).toContain('500.00'); expect(n.text).toMatch(/^Un remboursement/);
    const d = (await as(alice.tok).get(`/v1/shop/tickets/${tid}`)).body;
    expect(d.refunds).toEqual([{ amount: '500.00', status: 'approved' }]);
  });
  it('a large refund needs two different approvers; a rejection records the decision and tells the customer', async () => {
    const o = await order(alice, pricey, true); const tid = await ticketFor(o); // total 16000
    const r = await as(agent1).post(`${S}/tickets/${tid}/refund`, { amount: 9000, reason: 'Wrong order delivered' });
    expect((await approve(sup, r.body.approvalId)).body.status).toBe('pending');     // level 1
    expect((await approve(sup, r.body.approvalId)).status).toBe(403);                // supervisor cannot take level 2
    expect((await approve(ceo, r.body.approvalId)).body.status).toBe('approved');    // level 2 by someone else
    const r3 = await as(agent1).post(`${S}/tickets/${tid}/refund`, { amount: 6000, reason: 'Remaining balance' });
    expect((await approve(ceo, r3.body.approvalId)).body.status).toBe('pending');
    expect((await approve(ceo, r3.body.approvalId)).body.code).toBe('separation_of_duties'); // one person cannot approve both levels
    expect((await approve(ceo2, r3.body.approvalId)).body.status).toBe('approved');
    const o2 = await order(alice, pricey, true); const t2 = await ticketFor(o2);
    const r2 = await as(agent1).post(`${S}/tickets/${t2}/refund`, { amount: 100, reason: 'Late delivery gesture' });
    expect((await approve(sup, r2.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await t.db.query('select status from refund_requests where id=$1', [r2.body.refundId])).rows[0].status).toBe('rejected');
    expect((await as(alice.tok).get('/v1/notifications')).body.some((x: any) => x.kind === 'refund_rejected')).toBe(true);
    // after a rejection the amount is refundable again
    expect((await as(agent1).post(`${S}/tickets/${t2}/refund`, { amount: 100, reason: 'Late delivery gesture' })).status).toBe(201);
  });
});

describe('support metrics', () => {
  it('only supervisors see them, and they reflect real tickets', async () => {
    expect((await as(agent1).get(`${S}/metrics`)).status).toBe(403);
    const m = (await as(sup).get(`${S}/metrics`)).body;
    expect(m.total).toBeGreaterThan(5);
    expect(m.byStatus.map((x: any) => x.status)).toEqual(expect.arrayContaining(['closed', 'new']));
    expect(m.avg_first_response_min).toBeGreaterThanOrEqual(0); expect(m.satisfaction).toMatchObject({ avg_rating: 4, responses: 1 });
    expect(m.byAgent.length).toBeGreaterThan(0);
    expect(m.byCategory.reduce((s: number, c: any) => s + c.n, 0)).toBe(m.total);
  });
});

describe('CRM', () => {
  let carol: Cust, dave: Cust, eve: Cust;
  beforeAll(async () => {
    carol = await newCustomer(); dave = await newCustomer(); eve = await newCustomer();
    for (const [c, n, days] of [[carol, 3, 120], [dave, 2, 50]] as const) {
      for (let i = 0; i < n; i++) {
        const o = await order(c, cheap, true);
        await t.db.query(`update orders set created_at = now() - ($2 || ' days')::interval where id=$1`, [o, String(days)]);
      }
      await t.db.query(`update users set created_at = now() - interval '300 days' where id=$1`, [c.id]);
    }
    for (let i = 0; i < 3; i++) await ticket(eve, { category: 'delivery_delay', subject: `Late ${i}` });
  });
  it('lists customers with segments from real activity, filterable and searchable', async () => {
    const all = (await as(agent1).get(`${C}/customers`)).body;
    const seg = (c: Cust) => all.find((x: any) => x.id === c.id).segments;
    expect(seg(carol)).toEqual(['inactive']); expect(seg(dave)).toEqual(['at_risk']);
    expect(seg(eve)).toEqual(['new', 'frequent_complaints']);
    expect((await as(agent1).get(`${C}/customers?segment=at_risk`)).body.map((x: any) => x.id)).toEqual([dave.id]);
    expect((await as(agent1).get(`${C}/customers?q=${encodeURIComponent('%')}`)).body).toEqual([]);
    expect(all.every((x: any) => x.id !== mId)).toBe(true); // only customers
  });
  it('segment rules follow the settings', async () => {
    await as(ceo).patch('/v1/settings/crm.vip_orders', { value: 3, reason: 'test rule' });
    await as(ceo).patch('/v1/settings/crm.high_value_dzd', { value: 3000, reason: 'test rule' });
    const all = (await as(agent1).get(`${C}/customers`)).body;
    expect(all.find((x: any) => x.id === carol.id).segments).toEqual(['inactive', 'vip', 'high_value']); // 3 orders, 3,600 DZD
    await as(ceo).patch('/v1/settings/crm.vip_orders', { value: 10, reason: 'reset' });
    await as(ceo).patch('/v1/settings/crm.high_value_dzd', { value: 50000, reason: 'reset' });
  });
  it('viewing a profile needs permission and is logged; the profile combines orders, tickets, notes and follow-ups', async () => {
    expect((await as(hr).get(`${C}/customers/${eve.id}`)).status).toBe(403);
    expect((await as(eve.tok).get(`${C}/customers/${eve.id}`)).body.code).toBe('wrong_account_type');
    const p = (await as(agent1).get(`${C}/customers/${eve.id}`)).body;
    expect(p.tickets).toHaveLength(3); expect(p.stats.complaints_90d).toBe(3); expect(p.marketing_consent).toBe(false);
    const log = (await t.db.query(`select actor_id from audit_events where action='customer.viewed' and entity_id=$1`, [eve.id])).rows;
    expect(log).toEqual([{ actor_id: agent1Id }]);
    expect((await as(agent1).get(`${C}/customers/${mId}`)).status).toBe(404); // not a customer
  });
  it('notes and follow-ups: assignable to agents only, overdue list, only the assignee completes', async () => {
    expect((await as(agent1).post(`${C}/customers/${eve.id}/notes`, { body: 'Prefers calls in the evening' })).status).toBe(201);
    expect((await as(agent1).post(`${C}/customers/${eve.id}/followups`, { dueAt: 'not a date', note: 'call back' })).status).toBe(400);
    expect((await as(agent1).post(`${C}/customers/${eve.id}/followups`, { dueAt: new Date(Date.now() + 86400000).toISOString(), note: 'call back', assignedTo: hrId })).body.code).toBe('assignee_not_agent');
    const f = await as(agent1).post(`${C}/customers/${eve.id}/followups`, { dueAt: new Date(Date.now() - 3600000).toISOString(), note: 'Check delivery complaints', assignedTo: agent2Id });
    expect(f.status).toBe(201);
    expect((await as(agent1).get(`${C}/followups?overdue=true`)).body).toEqual([]);
    expect((await as(agent2).get(`${C}/followups?overdue=true`)).body.map((x: any) => x.id)).toEqual([f.body.id]);
    expect((await as(agent1).post(`${C}/followups/${f.body.id}/done`)).status).toBe(404);
    expect((await as(agent2).post(`${C}/followups/${f.body.id}/done`)).body.status).toBe('done');
    expect((await as(agent2).get(`${C}/followups`)).body).toEqual([]);
  });
  it('marketing consent is opt-in, set by the customer, and every change is audited', async () => {
    expect((await as(eve.tok).get('/v1/shop/me')).body.marketing_consent).toBe(false); // off until the customer says yes
    expect((await as(eve.tok).put('/v1/shop/me/marketing-consent', { consent: true })).body.marketingConsent).toBe(true);
    expect((await as(eve.tok).get('/v1/shop/me')).body.marketing_consent).toBe(true); // the app shows the current choice
    expect((await as(agent1).get(`${C}/customers/${eve.id}`)).body.marketing_consent).toBe(true);
    await as(eve.tok).put('/v1/shop/me/marketing-consent', { consent: false });
    const a = (await t.db.query(`select before, after from audit_events where action='consent.marketing' and entity_id=$1 order by id`, [eve.id])).rows;
    expect(a.map((x: any) => [x.before.consent, x.after.consent])).toEqual([[false, true], [true, false]]);
  });
});
