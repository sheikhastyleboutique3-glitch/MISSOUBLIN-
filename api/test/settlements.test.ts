import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW, companyDay } from './helpers';
import { normalizePhone } from '../src/common/phone';

// Chart codes are TEST FIXTURES (invented). Commission rates, driver fees and bonuses below are test numbers, not business policy.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: e, password: pw })).body.accessToken as string;
const F = '/v1/admin/finance', S = `${F}/settlements`, today = () => companyDay(0);
const A: Record<string, string> = {}; let ceo: string, fm: string, officer: string, approver: string, combo: string, cashier: string, agent: string, sup: string, acc: string;
let seq = 0, driver: { id: string; tok: string }, customer: { tok: string; addressId: string };
const M: Record<string, { id: string; tok: string; product: string }> = {};
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
const map = (key: string, code: string) => as(fm).put(`${F}/mappings/${key}`, { accountId: A[code] });
const bal = async (code: string) => Number((await t.db.query(`select coalesce(sum(l.debit-l.credit),0) as b from journal_lines l join journal_entries e on e.id=l.entry_id where e.status='posted' and l.account_id=$1`, [A[code]])).rows[0].b);

async function merchant(key: string, commission?: number) {
  const r = await http().post('/v1/merchant/register').send({ businessName: key, ownerName: 'Owner', email: `${key}@m.dz`, phone: `0661${String(++seq).padStart(6, '0')}`, password: PW, categoryCode: 'restaurants' });
  const tok = await login(`${key}@m.dz`);
  await as(ceo).post(`/v1/admin/merchants/${r.body.id}/decision`, { status: 'approved', reason: 'ok ok', commissionRate: commission });
  await as(tok).post('/v1/merchant/branches', { name: 'B', wilaya: 'Alger', commune: 'H', street: 's' });
  M[key] = { id: r.body.id, tok, product: (await as(tok).post('/v1/merchant/products', { name: 'Item', basePrice: 600 })).body.id };
}
async function delivered(key: string) {
  const m = M[key];
  await as(customer.tok).put('/v1/shop/cart/items', { productId: m.product, qty: 2 });
  const o = await as(customer.tok).post('/v1/shop/orders', { addressId: customer.addressId, paymentMethod: 'cod' }, { 'Idempotency-Key': `set-${++seq}-${Date.now()}` }); const id = o.body.id as string;
  for (const to of ['accepted', 'preparing', 'ready']) await as(m.tok).post(`/v1/merchant/orders/${id}/transition`, { to });
  const a = await as(ceo).post(`/v1/admin/dispatch/orders/${id}/assign`, {}); await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/accept`);
  const tn = (await t.db.query('select tracking_no from parcels where order_id=$1', [id])).rows[0].tracking_no; await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/pickup`, { trackingNo: tn });
  await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/deliver`, { code: (await t.db.query('select delivery_code from orders where id=$1', [id])).rows[0].delivery_code });
  return id;
}
/** An approved refund request for a delivered order (ticket, agent request, supervisor approval). */
async function approvedRefund(orderId: string, amount: number) {
  const tk = await as(customer.tok).post('/v1/shop/tickets', { category: 'damaged_goods', subject: 'Broken item', description: 'Item arrived broken', orderId });
  await as(agent).post(`/v1/admin/support/tickets/${tk.body.id}/claim`);
  const rq = await as(agent).post(`/v1/admin/support/tickets/${tk.body.id}/refund`, { amount, reason: 'Item damaged on arrival' });
  expect((await decide(sup, rq.body.approvalId)).body.status).toBe('approved'); return rq.body.refundId as string;
}
const process = () => as(acc).post(`${F}/outbox/process`);
const ids = async () => ({ m1: M.m1.id });

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  for (const [u, r] of [['fm', 'finance_manager'], ['officer', 'settlement_officer'], ['approver', 'settlement_approver'], ['cashier', 'cashier'], ['agent', 'support_agent'], ['sup', 'support_supervisor'], ['acc', 'accountant']]) await seedUser(t.db, t.boot, `${u}@test.dz`, r);
  fm = await login('fm@test.dz'); officer = await login('officer@test.dz'); approver = await login('approver@test.dz'); cashier = await login('cashier@test.dz'); agent = await login('agent@test.dz'); sup = await login('sup@test.dz'); acc = await login('acc@test.dz');
  const cid = await seedUser(t.db, t.boot, 'combo@test.dz', 'settlement_officer'); await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3),($1,$4,$3)', [cid, t.boot.roleIds.settlement_approver, 'company', t.boot.roleIds.finance_manager]); combo = await login('combo@test.dz');
  for (const [c, n, ty] of [['T10', 'Till', 'asset'], ['T11', 'Bank', 'asset'], ['T12', 'Cash with drivers', 'asset'], ['T20', 'Merchant payable', 'liability'], ['T30', 'Equity', 'equity'], ['T40', 'Commission and fees', 'revenue'], ['T52', 'Refunds', 'expense'], ['T53', 'Over/short', 'expense'], ['T60', 'Misc expense', 'expense'], ['T70', 'Driver cost', 'expense'], ['T71', 'Driver deductions recovered', 'revenue']]) A[c] = (await as(fm).post(`${F}/accounts`, { code: c, name: n, type: ty })).body.id;
  for (const [k, c] of [['cash_with_drivers', 'T12'], ['merchant_payable', 'T20'], ['commission_revenue', 'T40'], ['cash_over_short', 'T53'], ['refund_expense', 'T52'], ['driver_cost_expense', 'T70'], ['driver_deduction_recovery', 'T71']]) await map(k, c);
  const reg = await as(fm).post(`${F}/registers`, { name: 'Till', accountId: A.T10 }); void reg;
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  await as(ceo).patch('/v1/settings/logistics.driver_fee_dzd', { value: 150, reason: 'test fee' });
  await merchant('m1', 10); await merchant('m2', 20); await merchant('m3');
  const phone = '0557000001'; await http().post('/v1/shop/register').send({ phone, fullName: 'Customer One', password: 'secret-pass' });
  await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0] });
  const ct = await login(phone, 'secret-pass'); customer = { tok: ct, addressId: (await as(ct).post('/v1/shop/addresses', { label: 'H', wilaya: 'Alger', commune: 'X', street: 's' })).body.id };
  const d = await http().post('/v1/driver/register').send({ fullName: 'Driver One', phone: '0662000001', password: PW, vehicleType: 'motorcycle' });
  await as(ceo).post(`/v1/admin/drivers/${d.body.id}/decision`, { status: 'approved', reason: 'checked docs' }); driver = { id: d.body.id, tok: await login('0662000001') }; await as(driver.tok).patch('/v1/driver/availability', { availability: 'available' });
  // fund the till so cash payouts are possible
  const fund = await as(acc).post(`${F}/entries`, { date: today(), memo: 'Opening cash', lines: [{ accountId: A.T10, debit: 20000 }, { accountId: A.T30, credit: 20000 }] }); await as(fm).post(`${F}/entries/${fund.body.id}/post`);
  void ids;
});
afterAll(async () => { await t.app.close(); });

describe('merchant settlement', () => {
  let o1: string, o2: string, settlement: string;
  it('is calculated from posted ledger lines: sales, commission, refunds, adjustments, fees, net (checked by hand)', async () => {
    o1 = await delivered('m1'); o2 = await delivered('m1');
    const pre = (await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}`)).body; expect(pre.lines).toBe(0);   // nothing is posted yet: orders awaiting accounting are not settled
    expect(pre.ordersAwaitingAccounting).toBe(2);
    expect(await process().then(r => r.body)).toEqual({ posted: 2, blocked: 0 });
    expect((await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}`)).body).toMatchObject({ sales: '2400.00', commission: '240.00', net: '2160.00', lines: 2, ordersAwaitingAccounting: 0 });
    // "up to today" without a date means today in the company's time zone, the same as asking for that date explicitly (UTC differs for one hour of every day)
    const same = (await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}&upTo=${companyDay(0)}`)).body;
    expect(same).toMatchObject({ sales: '2400.00', lines: 2 });
    expect((await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}&upTo=tomorrow`)).body.code).toBe('period_invalid');
    // a refund of 500 that the merchant bears (paid from the till)
    const refund = await approvedRefund(o1, 500);
    const sess = await as(cashier).post(`${F}/registers/${(await as(fm).get(`${F}/registers`)).body[0].id}/sessions`); expect(sess.status).toBe(201);
    expect((await as(fm).post(`${F}/refunds/${refund}/pay`, { borneBy: 'merchant', method: 'cash', sourceAccountId: A.T10 })).status).toBe(200);
    // a fee of 50 and a credit of 30, each approved by someone other than the requester
    const fee = await as(officer).post(`${S}/merchant-adjustments`, { merchantId: M.m1.id, kind: 'fee', amount: 50, reason: 'Photo shoot fee', counterAccountId: A.T40 });
    expect((await decide(officer, fee.body.approvalId)).status).toBe(403);
    expect((await decide(approver, fee.body.approvalId)).body.status).toBe('approved');
    const cr = await as(officer).post(`${S}/merchant-adjustments`, { merchantId: M.m1.id, kind: 'credit', amount: 30, reason: 'Compensation for a delayed payout', counterAccountId: A.T60 });
    expect((await decide(approver, cr.body.approvalId)).body.status).toBe('approved');
    const pre2 = (await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}`)).body;
    expect(pre2).toMatchObject({ sales: '2400.00', commission: '240.00', refunds: '500.00', adjustments: '30.00', fees: '50.00', net: '1640.00', lines: 5 }); // 2400-240-500+30-50
    expect((await as(approver).get(`${S}/merchants/balances`)).body.find((x: any) => x.merchant_id === M.m1.id).owed).toBe('1640.00'); // the books agree
  });
  it('an adjustment needs the accounts to be configured before it is even requested', async () => {
    const bad = await as(officer).post(`${S}/merchant-adjustments`, { merchantId: M.m1.id, kind: 'debit', amount: 5, reason: 'to a group account', counterAccountId: '00000000-0000-0000-0000-000000000000' });
    expect(bad.body.code).toBe('account_not_postable');
    expect((await as(cashier).post(`${S}/merchant-adjustments`, { merchantId: M.m1.id, kind: 'debit', amount: 5, reason: 'no permission', counterAccountId: A.T40 })).status).toBe(403);
  });
  it('is created once per merchant, frozen, and approved by someone who did not calculate it', async () => {
    expect((await as(cashier).post(`${S}/merchants`, { partyId: M.m1.id, upTo: today() })).status).toBe(403);
    const c = await as(combo).post(`${S}/merchants`, { partyId: M.m1.id, upTo: today() }); expect(c.status).toBe(201); settlement = c.body.id;
    expect((await as(officer).post(`${S}/merchants`, { partyId: M.m1.id, upTo: today() })).body.code).toBe('settlement_open');
    expect((await as(officer).get(`${S}/merchants`)).body.find((x: any) => x.id === settlement).merchant_name).toBeTruthy(); // lists carry the party name for the screen
    expect((await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}`)).body).toMatchObject({ lines: 0, net: '0.00' });     // its lines are taken
    expect((await as(officer).post(`${S}/merchants/${settlement}/pay`, { method: 'cash', sourceAccountId: A.T10, reference: 'REF-X1' })).status).toBe(403);
    const s = await as(combo).post(`${S}/merchants/${settlement}/submit`); expect(s.body.status).toBe('pending_approval');
    expect((await decide(combo, s.body.approvalId)).body.code).toBe('separation_of_duties');        // the author holds the approval right but cannot use it on their own work
    expect((await decide(officer, s.body.approvalId)).status).toBe(403);
    expect((await decide(approver, s.body.approvalId)).body.status).toBe('approved');
    const d = (await as(approver).get(`${S}/merchants/${settlement}`)).body;
    expect(d).toMatchObject({ status: 'approved', net: '1640.00' }); expect(d.lines.map((l: any) => l.kind).sort()).toEqual(['adjustment', 'fee', 'order', 'order', 'refund']);
    expect(d.lines.filter((l: any) => l.kind === 'order').map((l: any) => [l.sales, l.commission])).toEqual([['1200.00', '120.00'], ['1200.00', '120.00']]);
  });
  it('figures are sealed and a ledger line can never be settled twice, even by direct SQL', async () => {
    await expect(t.db.query(`update merchant_settlement_lines set amount = 1 where settlement_id=$1`, [settlement])).rejects.toThrow(/sealed/);
    await expect(t.db.query(`delete from merchant_settlement_lines where settlement_id=$1`, [settlement])).rejects.toThrow(/sealed/);
    const line = (await t.db.query('select journal_line_id from merchant_settlement_lines where settlement_id=$1 limit 1', [settlement])).rows[0].journal_line_id;
    await expect(t.db.query(`insert into merchant_settlement_lines(settlement_id,journal_line_id,kind,amount) values ($1,$2,'other',1)`, [settlement, line])).rejects.toThrow(/sealed|unique|duplicate/);
    expect((await as(officer).post(`${S}/merchants/${settlement}/cancel`, { reason: 'trying to cancel an approved one' })).body.code).toBe('settlement_locked');
  });
  it('is paid by finance from a real till or bank, never by its author; the merchant balance drops to zero', async () => {
    const pay = (tok: string, b: object) => as(tok).post(`${S}/merchants/${settlement}/pay`, b);
    expect((await pay(combo, { method: 'cash', sourceAccountId: A.T10, reference: 'PAY-1' })).body.code).toBe('separation_of_duties');  // combo also holds the pay right but prepared it
    expect((await pay(fm, { method: 'bank', sourceAccountId: A.T10, reference: 'PAY-1' })).body.code).toBe('wrong_payment_source');
    const before = await bal('T10'); const r = await pay(fm, { method: 'cash', sourceAccountId: A.T10, reference: 'PAY-1' }); expect(r.body.status).toBe('paid');
    expect(await bal('T10')).toBe(before - 1640);
    const e = (await as(fm).get(`${F}/entries`)).body.find((x: any) => x.source_type === 'merchant_settlement');
    expect((await as(fm).get(`${F}/entries/${e.id}`)).body.lines.map((l: any) => [l.code, l.debit, l.credit, l.party_type])).toEqual([['T20', '1640.00', '0.00', 'merchant'], ['T10', '0.00', '1640.00', null]]);
    expect((await as(approver).get(`${S}/merchants/balances`)).body.find((x: any) => x.merchant_id === M.m1.id).owed).toBe('0.00');
    expect((await pay(fm, { method: 'cash', sourceAccountId: A.T10, reference: 'PAY-2' })).body.code).toBe('settlement_not_approved');
    expect((await as(officer).post(`${S}/merchants`, { partyId: M.m1.id, upTo: today() })).body.code).toBe('nothing_payable');       // nothing left, nothing double-paid
    expect((await t.db.query(`select 1 from notifications where kind='settlement_paid'`)).rowCount).toBe(1);
  });
  it('the merchant sees its own approved/paid statements and nobody else\'s', async () => {
    const list = (await as(M.m1.tok).get('/v1/merchant/settlements')).body; expect(list).toHaveLength(1); expect(list[0]).toMatchObject({ net: '1640.00', status: 'paid', payment_reference: 'PAY-1' });
    const d = (await as(M.m1.tok).get(`/v1/merchant/settlements/${settlement}`)).body; expect(d.lines.filter((l: any) => l.kind === 'order').map((l: any) => l.order_no)).toHaveLength(2);
    expect((await as(M.m2.tok).get(`/v1/merchant/settlements/${settlement}`)).status).toBe(404);
    expect((await as(M.m2.tok).get('/v1/merchant/settlements')).body).toEqual([]);
    expect((await as(customer.tok).get('/v1/merchant/settlements')).body.code).toBe('wrong_account_type');
  });
  it('a draft can be cancelled, which frees its ledger lines again', async () => {
    await delivered('m1'); await process();
    const c = await as(combo).post(`${S}/merchants`, { partyId: M.m1.id, upTo: today() }); expect(c.body).toMatchObject({ sales: '1200.00', net: '1080.00' });
    // the engine only stops the person who submitted; the settlement itself must also stop the person who calculated it
    const sub = await as(officer).post(`${S}/merchants/${c.body.id}/submit`);
    expect((await decide(combo, sub.body.approvalId)).body.code).toBe('separation_of_duties');
    const usedLine = (await t.db.query(`select journal_line_id from merchant_settlement_lines where settlement_id=$1 limit 1`, [settlement])).rows[0].journal_line_id;
    await t.db.query(`update merchant_settlements set status='draft' where id=$1`, [c.body.id]);                              // (test setup: reopen the draft to probe the table itself)
    await expect(t.db.query(`insert into merchant_settlement_lines(settlement_id,journal_line_id,kind,amount) values ($1,$2,'other',1)`, [c.body.id, usedLine])).rejects.toThrow(/unique|duplicate/);
    expect((await as(officer).post(`${S}/merchants/${c.body.id}/cancel`, { reason: 'no' })).status).toBe(400);
    expect((await as(officer).post(`${S}/merchants/${c.body.id}/cancel`, { reason: 'Created for the wrong period' })).body.status).toBe('cancelled');
    expect((await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}`)).body).toMatchObject({ lines: 1, net: '1080.00' });
  });
  it('a negative balance is carried forward, an uncommissioned merchant waits, and reversals show up as adjustments', async () => {
    const o = await delivered('m2'); await process();                                    // 1,200 at 20% -> 960 owed
    const refund = await approvedRefund(o, 1000);
    expect((await as(fm).post(`${F}/refunds/${refund}/pay`, { borneBy: 'merchant', method: 'cash', sourceAccountId: A.T10 })).status).toBe(200);
    expect((await as(officer).get(`${S}/merchants/preview?merchantId=${M.m2.id}`)).body).toMatchObject({ net: '-40.00', refunds: '1000.00' });
    expect((await as(officer).post(`${S}/merchants`, { partyId: M.m2.id, upTo: today() })).body).toMatchObject({ code: 'nothing_payable', details: { net: '-40.00' } });
    await delivered('m3'); await process();
    expect((await as(officer).get(`${S}/merchants/preview?merchantId=${M.m3.id}`)).body).toMatchObject({ lines: 0, ordersAwaitingAccounting: 1 });   // commission unknown: not settled, not guessed
    const adj = (await t.db.query(`select entry_id from merchant_adjustments where kind='credit'`)).rows[0].entry_id;
    expect((await as(fm).post(`${F}/entries/${adj}/reverse`, { date: today(), reason: 'Credit was approved in error' })).status).toBe(200);
    expect((await as(officer).get(`${S}/merchants/preview?merchantId=${M.m1.id}`)).body).toMatchObject({ adjustments: '-30.00' }); // the reversal reduces what is owed
  });
});

describe('driver settlement', () => {
  let settlement: string, deliveries: number;
  it('pays the fee recorded on each delivery, plus approved bonuses, minus deductions that cite their contractual basis', async () => {
    deliveries = (await as(officer).get(`${S}/drivers/preview?driverId=${driver.id}`)).body.deliveries;
    expect(deliveries).toBe(5); expect((await as(officer).get(`${S}/drivers/preview?driverId=${driver.id}`)).body).toMatchObject({ fees: '750.00', net: '750.00' });   // 5 deliveries x 150
    const bonus = await as(officer).post(`${S}/driver-adjustments`, { driverId: driver.id, kind: 'bonus', amount: 100, reason: 'Peak-hour bonus' });
    expect((await as(officer).get(`${S}/drivers/preview?driverId=${driver.id}`)).body.bonuses).toBe('0.00');                 // not counted until approved
    expect((await decide(approver, bonus.body.approvalId)).body.status).toBe('approved');
    expect((await as(officer).post(`${S}/driver-adjustments`, { driverId: driver.id, kind: 'deduction', amount: 40, reason: 'Damaged bag' })).body.code).toBe('deduction_basis_required');
    const ded = await as(officer).post(`${S}/driver-adjustments`, { driverId: driver.id, kind: 'deduction', amount: 40, reason: 'Damaged bag', authorizationRef: 'TEST clause: equipment damage' });
    expect((await decide(approver, ded.body.approvalId)).body.status).toBe('approved');
    expect((await as(officer).get(`${S}/drivers/preview?driverId=${driver.id}`)).body).toMatchObject({ deliveries: 5, fees: '750.00', bonuses: '100.00', deductions: '40.00', net: '810.00' });
    await expect(t.db.query(`insert into driver_adjustments(company_id,driver_id,kind,amount,reason,requested_by) select company_id, driver_id, 'deduction', 5, 'no basis', requested_by from driver_adjustments limit 1`)).rejects.toThrow(/deduction_needs_basis/); // enforced by the database too
  });
  it('is calculated, approved by someone else, and paid once with one balanced entry', async () => {
    const c = await as(combo).post(`${S}/drivers`, { partyId: driver.id, upTo: today() }); expect(c.body.net).toBe('810.00'); settlement = c.body.id;
    expect((await as(officer).post(`${S}/drivers`, { partyId: driver.id, upTo: today() })).body.code).toBe('settlement_open');
    expect((await as(officer).get(`${S}/drivers`)).body.find((x: any) => x.id === settlement).driver_name).toBeTruthy();
    const parties = (await as(officer).get(`${S}/drivers/parties`)).body; expect(parties.map((p: any) => p.id)).toContain(driver.id); expect(Object.keys(parties[0]).sort()).toEqual(['id', 'name', 'status']);
    expect((await as(cashier).get(`${S}/drivers/parties`)).status).toBe(403);
    const s = await as(combo).post(`${S}/drivers/${settlement}/submit`);
    expect((await decide(combo, s.body.approvalId)).body.code).toBe('separation_of_duties');
    expect((await decide(approver, s.body.approvalId)).body.status).toBe('approved');
    await expect(t.db.query(`delete from driver_settlement_items where settlement_id=$1`, [settlement])).rejects.toThrow(/sealed/);
    const pay = (tok: string) => as(tok).post(`${S}/drivers/${settlement}/pay`, { method: 'cash', sourceAccountId: A.T10, reference: 'DRV-1' });
    expect((await pay(combo)).body.code).toBe('separation_of_duties'); expect((await pay(officer)).status).toBe(403);
    expect((await pay(fm)).body.status).toBe('paid');
    const e = (await as(fm).get(`${F}/entries`)).body.find((x: any) => x.source_type === 'driver_settlement');
    expect((await as(fm).get(`${F}/entries/${e.id}`)).body.lines.map((l: any) => [l.code, l.debit, l.credit])).toEqual([['T70', '850.00', '0.00'], ['T71', '0.00', '40.00'], ['T10', '0.00', '810.00']]);
    expect((await as(officer).post(`${S}/drivers`, { partyId: driver.id, upTo: today() })).body.code).toBe('nothing_payable');   // every delivery is paid once
  });
  it('the driver sees their own earnings; others and customers cannot', async () => {
    const mine = (await as(driver.tok).get('/v1/driver/earnings')).body;
    expect(mine.pending).toMatchObject({ deliveries: 0, net: '0.00' }); expect(mine.settlements).toHaveLength(1); expect(mine.settlements[0]).toMatchObject({ net: '810.00', payment_reference: 'DRV-1' });
    expect((await as(customer.tok).get('/v1/driver/earnings')).body.code).toBe('wrong_account_type');
    expect((await as(driver.tok).get(`${S}/drivers`)).body.code).toBe('wrong_account_type');
    expect((await t.db.query(`select 1 from notifications where kind='earnings_paid'`)).rowCount).toBe(1);
  });
  it('a new delivery starts a new balance; cancelling a draft releases deliveries and adjustments', async () => {
    await delivered('m1');
    const bonus = await as(officer).post(`${S}/driver-adjustments`, { driverId: driver.id, kind: 'bonus', amount: 20, reason: 'Extra effort' }); await decide(approver, bonus.body.approvalId);
    const c = await as(officer).post(`${S}/drivers`, { partyId: driver.id, upTo: today() }); expect(c.body).toMatchObject({ deliveries: 1, net: '170.00' });
    expect((await as(officer).post(`${S}/drivers/${c.body.id}/cancel`, { reason: 'Recalculating next week' })).body.status).toBe('cancelled');
    expect((await as(officer).get(`${S}/drivers/preview?driverId=${driver.id}`)).body).toMatchObject({ deliveries: 1, bonuses: '20.00', net: '170.00' });
  });
});

describe('Scenario A, step 14: merchant settlement is calculated, and the cash trail agrees', () => {
  it('cash drivers collected = cash handed over + cash still held; merchants are owed exactly what the ledger says', async () => {
    const held = Number((await t.db.query(`select coalesce(sum(amount),0) as s from cod_collections where settled_at is null`)).rows[0].s);
    const unposted = Number((await t.db.query(`select coalesce(sum(o.total),0) as s from finance_outbox f join orders o on o.id::text=f.ref_id where f.type='order_completed' and f.status <> 'posted'`)).rows[0].s);
    expect(unposted).toBeGreaterThan(0);                                                  // two events are still waiting (one blocked, one not yet processed)
    expect(await bal('T12') + unposted).toBe(held);                                       // cash with drivers in the books + events not yet posted = cash drivers hold
    const owed = (await as(approver).get(`${S}/merchants/balances`)).body; const sum = owed.reduce((s: number, x: any) => s + Number(x.owed), 0);
    expect(Math.round(sum * 100) / 100).toBe(-(await bal('T20')));                       // sub-ledger = control account
    expect((await t.db.query(`select e.id from journal_entries e join journal_lines l on l.entry_id=e.id where e.status='posted' group by e.id having sum(l.debit) <> sum(l.credit)`)).rowCount).toBe(0);
  });
});
