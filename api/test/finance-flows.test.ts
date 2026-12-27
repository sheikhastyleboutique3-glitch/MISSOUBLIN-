import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';

// Chart codes are TEST FIXTURES (invented), not the national chart.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: e, password: pw })).body.accessToken as string;
const F = '/v1/admin/finance', today = () => new Date().toISOString().slice(0, 10);
const A: Record<string, string> = {}; let ceo: string, fm: string, acc1: string, acc2: string, cashier: string, sup: string, agent: string;
let seq = 0, driver: { id: string; tok: string }, customer: { tok: string; addressId: string; id: string }, regId: string, bankId: string;
const M: Record<string, { id: string; tok: string; product: string }> = {};

const bal = async (code: string) => Number((await t.db.query(`select coalesce(sum(l.debit-l.credit),0) as b from journal_lines l join journal_entries e on e.id=l.entry_id where e.status='posted' and l.account_id=$1`, [A[code]])).rows[0].b);
async function account(code: string, name: string, type: string) { const r = await as(fm).post(`${F}/accounts`, { code, name, type }); A[code] = r.body.id; }
async function merchant(key: string, commission?: number) {
  const email = `${key}@m.dz`;
  const r = await http().post('/v1/merchant/register').send({ businessName: key, ownerName: 'Owner', email, phone: `0661${String(++seq).padStart(6, '0')}`, password: PW, categoryCode: 'restaurants' });
  const tok = await login(email);
  await as(ceo).post(`/v1/admin/merchants/${r.body.id}/decision`, { status: 'approved', reason: 'ok ok', commissionRate: commission });
  await as(tok).post('/v1/merchant/branches', { name: 'B', wilaya: 'Alger', commune: 'H', street: 's' });
  const product = (await as(tok).post('/v1/merchant/products', { name: 'Item', basePrice: 600 })).body.id;
  M[key] = { id: r.body.id, tok, product };
}
/** A real order, driven through merchant, dispatch and driver to cash collected. Returns ids. */
async function delivered(key: string) {
  const m = M[key];
  await as(customer.tok).put('/v1/shop/cart/items', { productId: m.product, qty: 2 });
  const o = await as(customer.tok).post('/v1/shop/orders', { addressId: customer.addressId, paymentMethod: 'cod' }, { 'Idempotency-Key': `fin-${++seq}-${Date.now()}` });
  expect(o.status).toBe(201); const id = o.body.id as string;
  for (const to of ['accepted', 'preparing', 'ready']) expect((await as(m.tok).post(`/v1/merchant/orders/${id}/transition`, { to })).status).toBe(200);
  const a = await as(ceo).post(`/v1/admin/dispatch/orders/${id}/assign`, {}); expect(a.status).toBe(201);
  await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/accept`);
  const tn = (await t.db.query('select tracking_no from parcels where order_id=$1', [id])).rows[0].tracking_no;
  expect((await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/pickup`, { trackingNo: tn })).status).toBe(200);
  const code = (await t.db.query('select delivery_code from orders where id=$1', [id])).rows[0].delivery_code;
  expect((await as(driver.tok).post(`/v1/driver/assignments/${a.body.id}/deliver`, { code })).status).toBe(200);
  return id;
}
const outbox = async (orderId: string) => (await t.db.query(`select status, blocked_reason, entry_id from finance_outbox where ref_id=$1`, [orderId])).rows[0];
const map = (key: string, code: string) => as(fm).put(`${F}/mappings/${key}`, { accountId: A[code] });

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  await seedUser(t.db, t.boot, 'fm@test.dz', 'finance_manager'); fm = await login('fm@test.dz');
  await seedUser(t.db, t.boot, 'acc1@test.dz', 'accountant'); acc1 = await login('acc1@test.dz');
  await seedUser(t.db, t.boot, 'acc2@test.dz', 'accountant'); acc2 = await login('acc2@test.dz');
  await seedUser(t.db, t.boot, 'cash@test.dz', 'cashier'); cashier = await login('cash@test.dz');
  await seedUser(t.db, t.boot, 'sup@test.dz', 'support_supervisor'); sup = await login('sup@test.dz');
  await seedUser(t.db, t.boot, 'agent@test.dz', 'support_agent'); agent = await login('agent@test.dz');
  for (const [c, n, ty] of [['T10', 'Till', 'asset'], ['T11', 'Bank', 'asset'], ['T12', 'Cash with drivers', 'asset'], ['T13', 'Advances', 'asset'], ['T20', 'Merchant payable', 'liability'], ['T21', 'Tax payable', 'liability'], ['T22', 'Withholdings', 'liability'], ['T23', 'Employer charges due', 'liability'],
    ['T30', 'Equity', 'equity'], ['T40', 'Commission', 'revenue'], ['T41', 'Delivery', 'revenue'], ['T50', 'Salaries', 'expense'], ['T51', 'Employer charges', 'expense'], ['T52', 'Refunds', 'expense'], ['T53', 'Over/short', 'expense'], ['T60', 'Misc expense', 'expense'], ['T14', 'Payroll bank', 'asset']]) await account(c, n, ty);
  regId = (await as(fm).post(`${F}/registers`, { name: 'Main till', accountId: A.T10 })).body.id;
  bankId = (await as(fm).post(`${F}/banks`, { name: 'Test bank', accountId: A.T11, accountNumber: '00799999000123456789' })).body.id;
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  await merchant('m1', 10);
  const phone = '0556000001'; await http().post('/v1/shop/register').send({ phone, fullName: 'Customer One', password: 'secret-pass' });
  await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0] });
  const ct = await login(phone, 'secret-pass'); customer = { tok: ct, addressId: (await as(ct).post('/v1/shop/addresses', { label: 'H', wilaya: 'Alger', commune: 'X', street: 's' })).body.id, id: (await as(ct).get('/v1/shop/me')).body.id };
  const d = await http().post('/v1/driver/register').send({ fullName: 'Driver One', phone: '0662000001', password: PW, vehicleType: 'motorcycle' });
  await as(ceo).post(`/v1/admin/drivers/${d.body.id}/decision`, { status: 'approved', reason: 'checked docs' });
  driver = { id: d.body.id, tok: await login('0662000001') }; await as(driver.tok).patch('/v1/driver/availability', { availability: 'available' });
});
afterAll(async () => { await t.app.close(); });

describe('business events become journal entries only when accounting is ready', () => {
  it('pickers: postable accounts (codes and names only) for cash staff, bank accounts with the number masked', async () => {
    const acc = await as(cashier).get(`${F}/accounts/postable`);
    expect(acc.status).toBe(200); expect(acc.body.length).toBeGreaterThan(0); expect(Object.keys(acc.body[0]).sort()).toEqual(['code', 'id', 'name', 'type']);
    expect((await as(agent).get(`${F}/accounts/postable`)).status).toBe(403);
    const banks = (await as(cashier).get(`${F}/banks`)).body; const b = banks.find((x: any) => x.id === bankId);
    expect(b.account_number).toBe('••••6789'); expect(JSON.stringify(banks)).not.toContain('00799999'); expect(b).not.toHaveProperty('account_number_enc');
    expect((await as(agent).get(`${F}/banks`)).status).toBe(403);
  });
  let o1: string, o2: string;
  it('a delivered order is queued; with no accounts mapped it is blocked with the reason, never lost', async () => {
    o1 = await delivered('m1');
    expect(await outbox(o1)).toMatchObject({ status: 'pending' });
    expect((await as(cashier).post(`${F}/outbox/process`)).status).toBe(403);
    expect((await as(acc1).post(`${F}/outbox/process`)).body).toEqual({ posted: 0, blocked: 1 });
    expect(await outbox(o1)).toMatchObject({ status: 'blocked', blocked_reason: 'accounting_not_configured:cash_with_drivers' });
    expect((await as(acc1).get(`${F}/outbox?status=blocked`)).body).toHaveLength(1);
  });
  it('once mapped, it posts a balanced entry: cash with the driver, merchant share, commission', async () => {
    for (const [k, c] of [['cash_with_drivers', 'T12'], ['merchant_payable', 'T20'], ['commission_revenue', 'T40'], ['cash_over_short', 'T53']]) expect((await map(k, c)).status).toBe(200);
    expect((await as(acc1).post(`${F}/outbox/process`)).body).toEqual({ posted: 1, blocked: 0 });
    const ob = await outbox(o1); expect(ob.status).toBe('posted');
    const e = (await as(acc1).get(`${F}/entries/${ob.entry_id}`)).body;
    expect(e.lines.map((l: any) => [l.code, l.debit, l.credit])).toEqual([['T12', '1200.00', '0.00'], ['T20', '0.00', '1080.00'], ['T40', '0.00', '120.00']]); // 1,200 total, 10% commission on the 1,200 goods
    expect(e.lines[1]).toMatchObject({ party_type: 'merchant', party_id: M.m1.id });
    expect((await as(acc1).post(`${F}/outbox/process`)).body).toEqual({ posted: 0, blocked: 0 });  // never posted twice
    await expect(t.db.query(`insert into journal_entries(company_id,entry_date,period_id,source_type,source_id,memo) select company_id, entry_date, period_id, source_type, source_id, 'dup' from journal_entries where id=$1`, [ob.entry_id])
      .then(async r => { const id = (await t.db.query(`select id from journal_entries where memo='dup'`)).rows[0].id; await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,debit) values ($1,1,$2,1)`, [id, A.T10]); await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,credit) values ($1,2,$2,1)`, [id, A.T30]); return t.db.query(`update journal_entries set status='posted', entry_no='JE-DUP' where id=$1`, [id]); })).rejects.toThrow(/one_entry_per_source/);
    await t.db.query(`delete from journal_lines where entry_id in (select id from journal_entries where memo='dup')`); await t.db.query(`delete from journal_entries where memo='dup'`);
  });
  it('a merchant without a commission rate blocks its events until the rate is set; nothing is guessed', async () => {
    await merchant('m2');                                    // approved without a commission
    o2 = await delivered('m2');
    await as(acc1).post(`${F}/outbox/process`);
    expect(await outbox(o2)).toMatchObject({ status: 'blocked', blocked_reason: 'commission_not_set' });
    expect((await as(acc1).patch(`/v1/admin/merchants/${M.m2.id}/commission`, { rate: 12.5, reason: 'Signed agreement' })).status).toBe(403);
    expect((await as(ceo).patch(`/v1/admin/merchants/${M.m2.id}/commission`, { rate: 12.5, reason: 'Signed agreement' })).body.commissionRate).toBe(12.5);
    await as(acc1).post(`${F}/outbox/process`);
    const e = (await as(acc1).get(`${F}/entries/${(await outbox(o2)).entry_id}`)).body;
    expect(e.lines.map((l: any) => l.credit)).toEqual(['0.00', '1050.00', '150.00']);          // 12.5% of 1,200
  });
  it('delivery fee and tax collected are booked to their own accounts', async () => {
    await as(ceo).patch('/v1/settings/orders.delivery_fee_dzd', { value: 200, reason: 'test fee' }); await as(ceo).patch('/v1/settings/orders.tax_rate_percent', { value: 10, reason: 'test rate' });
    const o = await delivered('m1');
    await as(ceo).patch('/v1/settings/orders.delivery_fee_dzd', { value: 0, reason: 'reset' }); await as(ceo).patch('/v1/settings/orders.tax_rate_percent', { value: 0, reason: 'reset' });
    await as(acc1).post(`${F}/outbox/process`); expect((await outbox(o)).status).toBe('blocked');   // delivery_revenue / tax_payable not mapped yet
    await map('delivery_revenue', 'T41'); await map('tax_payable', 'T21'); await as(acc1).post(`${F}/outbox/process`);
    const e = (await as(acc1).get(`${F}/entries/${(await outbox(o)).entry_id}`)).body;
    expect(e.lines.map((l: any) => [l.code, l.debit, l.credit])).toEqual([['T12', '1520.00', '0.00'], ['T20', '0.00', '1080.00'], ['T40', '0.00', '120.00'], ['T41', '0.00', '200.00'], ['T21', '0.00', '120.00']]);
    const total = e.lines.reduce((s: number, l: any) => s + Number(l.debit) - Number(l.credit), 0); expect(total).toBe(0);
  });
});

describe('cash from drivers and the till', () => {
  it('shows what each driver holds; the ledger agrees with the delivery records', async () => {
    const dc = (await as(cashier).get(`${F}/driver-cash`)).body; expect(dc).toHaveLength(1); expect(dc[0]).toMatchObject({ deliveries: 3, amount: '3920.00' });
    expect(await bal('T12')).toBe(3920);
  });
  it('a handover needs an open till session; a shortfall is booked as a difference and flagged above the limit', async () => {
    expect((await as(cashier).post(`${F}/handovers`, { driverId: driver.id, registerId: regId, receivedAmount: 3720 })).body.code).toBe('no_open_session');
    expect((await as(acc1).post(`${F}/registers/${regId}/sessions`)).status).toBe(403);
    const s = await as(cashier).post(`${F}/registers/${regId}/sessions`); expect(s.status).toBe(201); expect(s.body.opening_float).toBe('0.00');
    expect((await as(cashier).post(`${F}/registers/${regId}/sessions`)).body.code).toBe('session_already_open');
    await as(ceo).patch('/v1/settings/treasury.difference_flag_dzd', { value: 100, reason: 'test limit' });
    const h = await as(cashier).post(`${F}/handovers`, { driverId: driver.id, registerId: regId, receivedAmount: 3720 });
    expect(h.body).toMatchObject({ expected: '3920.00', received: '3720.00', difference: '-200.00', deliveries: 3, flagged: true });
    const e = (await as(acc1).get(`${F}/entries`)).body.find((x: any) => x.source_type === 'cod_handover');
    expect((await as(acc1).get(`${F}/entries/${e.id}`)).body.lines.map((l: any) => [l.code, l.debit, l.credit])).toEqual([['T10', '3720.00', '0.00'], ['T12', '0.00', '3920.00'], ['T53', '200.00', '0.00']]);
    expect(await bal('T12')).toBe(0); expect(await bal('T10')).toBe(3720); expect((await as(cashier).get(`${F}/driver-cash`)).body).toEqual([]);
    expect((await t.db.query(`select 1 from audit_events where action='cash.difference.flagged'`)).rowCount).toBe(1);
    expect((await as(cashier).post(`${F}/handovers`, { driverId: driver.id, registerId: regId, receivedAmount: 1 })).body.code).toBe('nothing_to_hand_over');
    expect((await t.db.query('select count(*)::int as n from cod_collections where settled_at is null')).rows[0].n).toBe(0);
  });
  it('closing the till compares the count with the books; a difference waits for a different reviewer', async () => {
    const sid = (await t.db.query(`select id from cash_sessions where status='open'`)).rows[0].id;
    const pay = await as(cashier).post(`${F}/sessions/${sid}/movements`, { kind: 'payment', amount: 20, reason: 'Stationery', counterAccountId: A.T60 }); expect(pay.status).toBe(201);
    expect((await as(cashier).post(`${F}/sessions/${sid}/movements`, { kind: 'payment', amount: 999999, reason: 'Too much', counterAccountId: A.T60 })).body.code).toBe('insufficient_cash');
    const c = await as(cashier).post(`${F}/sessions/${sid}/close`, { counted: 3550 });                   // the books say 3,700
    expect(c.body).toMatchObject({ expected: '3700.00', counted: '3550.00', difference: '-150.00', status: 'pending_review', flagged: true });
    expect((await as(cashier).post(`${F}/sessions/${sid}/movements`, { kind: 'receipt', amount: 5, reason: 'late', counterAccountId: A.T60 })).body.code).toBe('session_not_open');
    expect((await as(cashier).post(`${F}/sessions/${sid}/review`, { note: 'looked into it' })).status).toBe(403);
    expect((await as(fm).post(`${F}/sessions/${sid}/review`, { note: '' })).status).toBe(400);
    const r = await as(fm).post(`${F}/sessions/${sid}/review`, { note: 'Count rechecked: 150 DZD missing, recorded as a loss' });
    expect(r.body.status).toBe('reviewed'); expect(await bal('T10')).toBe(3550);                          // the books now agree with the count
    expect((await as(fm).post(`${F}/sessions/${sid}/review`, { note: 'again please' })).body.code).toBe('session_not_pending_review');
  });
  it('the person who counted cannot review their own difference', async () => {
    const s = await as(ceo).post(`${F}/registers/${regId}/sessions`); expect(s.status).toBe(201);
    await as(ceo).post(`${F}/sessions/${s.body.id}/close`, { counted: 3560 });
    expect((await as(ceo).post(`${F}/sessions/${s.body.id}/review`, { note: 'my own difference' })).body.code).toBe('separation_of_duties');
    expect((await as(fm).post(`${F}/sessions/${s.body.id}/review`, { note: 'Surplus of 10 DZD, cause unknown' })).body.status).toBe('reviewed'); expect(await bal('T10')).toBe(3560);
  });
  it('an exact count needs no review', async () => {
    const s = await as(cashier).post(`${F}/registers/${regId}/sessions`); expect(s.body.opening_float).toBe('3560.00');
    expect((await as(cashier).post(`${F}/sessions/${s.body.id}/close`, { counted: 3560 })).body).toMatchObject({ difference: '0.00', status: 'reviewed', flagged: false });
  });
});

describe('refund payouts', () => {
  let refund: string, order: string;
  beforeAll(async () => {
    order = (await t.db.query(`select id from orders where status='completed' order by created_at limit 1`)).rows[0].id;
    const tk = await as(customer.tok).post('/v1/shop/tickets', { category: 'damaged_goods', subject: 'Broken item', description: 'Item arrived broken', orderId: order });
    await as(agent).post(`/v1/admin/support/tickets/${tk.body.id}/claim`);
    const rq = await as(agent).post(`/v1/admin/support/tickets/${tk.body.id}/refund`, { amount: 500, reason: 'Item damaged on arrival' });
    await as(sup).post(`/v1/approvals/${rq.body.approvalId}/decision`, { decision: 'approved', comment: 'photo seen' }); refund = rq.body.refundId;
  });
  it('only an approved refund can be paid, by someone with the payout right, from a real till or bank', async () => {
    expect((await as(cashier).get(`${F}/refunds/pending`)).status).toBe(403);
    expect((await as(fm).get(`${F}/refunds/pending`)).body.map((x: any) => x.id)).toEqual([refund]);
    const pay = (b: object) => as(fm).post(`${F}/refunds/${refund}/pay`, b);
    expect((await pay({ borneBy: 'merchant', method: 'cash', sourceAccountId: A.T11 })).body.code).toBe('wrong_payment_source');
    expect((await pay({ borneBy: 'merchant', method: 'cash', sourceAccountId: A.T10 })).body.code).toBe('no_open_session');
    const s = await as(cashier).post(`${F}/registers/${regId}/sessions`); expect(s.status).toBe(201);
    expect((await as(cashier).post(`/v1/admin/finance/refunds/${refund}/pay`, { borneBy: 'merchant', method: 'cash', sourceAccountId: A.T10 })).status).toBe(403);
    // whoever asked for or approved the refund cannot pay it, even once given the payout right
    const fmRole = (await t.db.query(`select id from roles where code='finance_manager'`)).rows[0].id;
    const ids = (await t.db.query(`select r.requested_by as a, s.decided_by as b from approval_requests r join approval_steps s on s.request_id=r.id where r.type='refund' and r.payload->>'refundId'=$1`, [refund])).rows[0];
    for (const [uid, tok] of [[ids.a, agent], [ids.b, sup]]) {
      await t.db.query(`insert into user_roles(user_id, role_id, scope_type) values ($1,$2,'company')`, [uid, fmRole]);
      expect((await as(tok).post(`${F}/refunds/${refund}/pay`, { borneBy: 'merchant', method: 'cash', sourceAccountId: A.T10 })).body.code).toBe('separation_of_duties');
      await t.db.query(`delete from user_roles where user_id=$1 and role_id=$2`, [uid, fmRole]);
    }
    const ok = await pay({ borneBy: 'merchant', method: 'cash', sourceAccountId: A.T10 }); expect(ok.body.amount).toBe('500.00');
    const e = (await as(acc1).get(`${F}/entries`)).body.find((x: any) => x.source_type === 'refund_payout');
    expect((await as(acc1).get(`${F}/entries/${e.id}`)).body.lines.map((l: any) => [l.code, l.debit, l.credit, l.party_type])).toEqual([['T20', '500.00', '0.00', 'merchant'], ['T10', '0.00', '500.00', null]]);
    expect(await bal('T10')).toBe(3060);
    expect((await pay({ borneBy: 'company', method: 'cash', sourceAccountId: A.T10 })).body.code).toBe('refund_already_paid');
    expect((await as(customer.tok).get('/v1/notifications')).body.find((n: any) => n.kind === 'refund_paid').text).toMatch(/^تخلص الاسترجاع تاعك 500\.00 دج/);
    expect((await t.db.query(`select kind from cash_movements where entry_id=$1`, [e.id])).rows[0].kind).toBe('payment');
  });
  it('a refund the company bears is an expense; an unapproved one cannot be paid', async () => {
    const tk = (await t.db.query(`select ticket_id from refund_requests limit 1`)).rows[0].ticket_id;
    const r2 = (await t.db.query(`insert into refund_requests(company_id,ticket_id,order_id,amount,reason,status,requested_by) select company_id, $1, order_id, 100, 'goodwill', 'approved', requested_by from refund_requests limit 1 returning id`, [tk])).rows[0].id;
    expect((await as(fm).post(`${F}/refunds/${r2}/pay`, { borneBy: 'company', method: 'cash', sourceAccountId: A.T10 })).body.code).toBe('accounting_not_configured');
    await map('refund_expense', 'T52');
    expect((await as(fm).post(`${F}/refunds/${r2}/pay`, { borneBy: 'company', method: 'cash', sourceAccountId: A.T10 })).status).toBe(200);
    expect(await bal('T52')).toBe(100);
    const r3 = (await t.db.query(`insert into refund_requests(company_id,ticket_id,order_id,amount,reason,status,requested_by) select company_id, $1, order_id, 50, 'pending one', 'pending', requested_by from refund_requests limit 1 returning id`, [tk])).rows[0].id;
    expect((await as(fm).post(`${F}/refunds/${r3}/pay`, { borneBy: 'company', method: 'cash', sourceAccountId: A.T10 })).body.code).toBe('refund_not_approved');
  });
});

describe('bank reconciliation', () => {
  it('matches statement lines to ledger lines; ambiguous or mismatching ones are left for a person', async () => {
    const dep = async (amt: number) => { const e = await as(acc1).post(`${F}/entries`, { date: today(), memo: 'bank', lines: [{ accountId: A.T11, debit: amt }, { accountId: A.T30, credit: amt }] }); await as(acc2).post(`${F}/entries/${e.body.id}/post`); };
    await dep(5000); await dep(100); await dep(100);
    const wd = await as(acc1).post(`${F}/entries`, { date: today(), memo: 'bank fee', lines: [{ accountId: A.T60, debit: 250 }, { accountId: A.T11, credit: 250 }] }); await as(acc2).post(`${F}/entries/${wd.body.id}/post`);
    const rows = [{ date: today(), amount: 5000, description: 'Deposit', reference: 'D1' }, { date: today(), amount: 100, description: 'Deposit', reference: 'D2' }, { date: today(), amount: 100, description: 'Deposit', reference: 'D3' }, { date: today(), amount: -250, description: 'Fee', reference: 'F1' }, { date: today(), amount: 777, description: 'Unknown credit', reference: 'U1' }];
    expect((await as(cashier).post(`${F}/banks/${bankId}/transactions`, { rows })).status).toBe(403);
    expect((await as(acc1).post(`${F}/banks/${bankId}/transactions`, { rows })).body).toEqual({ added: 5, skipped: 0 });
    expect((await as(acc1).post(`${F}/banks/${bankId}/transactions`, { rows })).body).toEqual({ added: 0, skipped: 5 });   // importing the same file twice adds nothing
    expect((await as(acc1).post(`${F}/banks/${bankId}/auto-match`)).body).toEqual({ matched: 2, left: 3 });                // 5,000 and -250 are unambiguous; the two 100s are not
    const rec = (await as(acc1).get(`${F}/banks/${bankId}/reconciliation`)).body;
    expect(rec.unmatchedStatement.map((x: any) => x.amount).sort()).toEqual(['100.00', '100.00', '777.00']); expect(rec.unmatchedLedger.map((x: any) => x.amount).sort()).toEqual(['100.00', '100.00']);
    const d2 = rec.unmatchedStatement.find((x: any) => x.reference === 'D2'), d3 = rec.unmatchedStatement.find((x: any) => x.reference === 'D3'), u1 = rec.unmatchedStatement.find((x: any) => x.reference === 'U1');
    const [l1, l2] = rec.unmatchedLedger.map((x: any) => x.id);
    expect((await as(acc1).post(`${F}/bank-transactions/${u1.id}/match`, { lineId: l1 })).body.code).toBe('amount_mismatch');
    expect((await as(acc1).post(`${F}/bank-transactions/${d2.id}/match`, { lineId: l1 })).body.status).toBe('matched');
    expect((await as(acc1).post(`${F}/bank-transactions/${d3.id}/match`, { lineId: l1 })).body.code).toBe('ledger_line_already_matched');
    expect((await as(acc1).post(`${F}/bank-transactions/${d2.id}/match`, { lineId: l2 })).body.code).toBe('already_matched');
    const after = (await as(acc1).get(`${F}/banks/${bankId}/reconciliation`)).body;
    expect(after.unmatchedStatement.map((x: any) => x.reference).sort()).toEqual(['D3', 'U1']); expect(after.unmatchedLedger).toHaveLength(1);
    expect(after).toMatchObject({ ledgerBalance: '4950.00', statementTotal: '5727.00', explained: true });                  // 777 and one 100 are the differences, and they are listed
  });
});

describe('payroll posting', () => {
  it('a paid payroll run becomes one balanced entry: expense, employer charges, withholdings, advances, net pay', async () => {
    const emp = (await t.db.query(`insert into employees(company_id,employee_no,full_name,hire_date) values ($1,'EMP-99001','Fixture Employee','2026-01-01') returning id`, [t.boot.companyId])).rows[0].id;
    const uid = (await t.db.query(`select id from users where email='fm@test.dz'`)).rows[0].id;
    const con = (await t.db.query(`insert into employment_contracts(employee_id,type,start_date,base_salary,status,created_by) values ($1,'permanent','2026-01-01',60000,'active',$2) returning id`, [emp, uid])).rows[0].id;
    const run = (await t.db.query(`insert into payroll_runs(company_id,period_start,period_end,prepared_by) values ($1,'2026-03-01','2026-03-31',$2) returning id`, [t.boot.companyId, uid])).rows[0].id;
    const item = (await t.db.query(`insert into payroll_items(run_id,employee_id,contract_id,base_salary,gross,reimbursements,deductions_total,net,employer_cost,attendance) values ($1,$2,$3,60000,63000,0,18640,44360,15750,'{}') returning id`, [run, emp, con])).rows[0].id;
    for (const [c, k, a, s] of [['absence', 'deduction', 2000, 'attendance'], ['test_social', 'deduction', 6300, 'rule'], ['test_tax', 'deduction', 5340, 'rule'], ['advance_recovery', 'deduction', 5000, 'advance'], ['test_employer', 'employer_cost', 15750, 'rule']] as const)
      await t.db.query(`insert into payroll_lines(item_id,seq,code,label,kind,amount,source) values ($1,1,$2,$2,$3,$4,$5)`, [item, c, k, a, s]);
    await t.db.query(`update payroll_runs set status='paid', paid_by=$2, paid_at=now(), payment_method='bank_transfer', payment_reference='BT-FIX', total_net=44360 where id=$1`, [run, uid]);
    await t.db.query(`insert into finance_outbox(company_id,type,ref_id,payload) values ($1,'payroll_paid',$2,$3)`, [t.boot.companyId, run, JSON.stringify({ at: `${today()}T12:00:00Z` })]);
    await as(acc1).post(`${F}/outbox/process`);
    expect((await t.db.query(`select status, blocked_reason from finance_outbox where ref_id=$1`, [run])).rows[0]).toMatchObject({ status: 'blocked', blocked_reason: 'accounting_not_configured:payroll_bank' });
    for (const [k, c] of [['salary_expense', 'T50'], ['employer_charges_expense', 'T51'], ['employer_charges_payable', 'T23'], ['payroll_withholdings_payable', 'T22'], ['advances_receivable', 'T13'], ['payroll_bank', 'T14']]) await map(k, c);
    await as(acc1).post(`${F}/outbox/process`);
    const ob = (await t.db.query(`select entry_id from finance_outbox where ref_id=$1`, [run])).rows[0];
    const e = (await as(acc1).get(`${F}/entries/${ob.entry_id}`)).body;
    expect(e.lines.map((l: any) => [l.code, l.debit, l.credit])).toEqual([['T50', '61000.00', '0.00'], ['T51', '15750.00', '0.00'], ['T23', '0.00', '15750.00'], ['T22', '0.00', '11640.00'], ['T13', '0.00', '5000.00'], ['T14', '0.00', '44360.00']]);
    expect((await t.db.query('select journal_entry_id from payroll_runs where id=$1', [run])).rows[0].journal_entry_id).toBe(ob.entry_id);   // the run points to its entry
  });
});

describe('Scenario E: financial reconciliation', () => {
  it('books, drivers, tills and merchants all agree; errors are corrected by reversal; reports follow', async () => {
    // 1-2. transactions recorded and payments matched: cash with drivers in the books = cash drivers still hold
    const held = Number((await t.db.query(`select coalesce(sum(amount),0) as s from cod_collections where settled_at is null`)).rows[0].s);
    expect(await bal('T12')).toBe(held);
    // merchant payable in the books = merchants' shares of completed orders, less refunds they bear
    expect(await bal('T10')).toBe(3060 - 100);
    // 3-5. every posted entry balances, and flagged differences exist for review
    expect((await t.db.query(`select e.id from journal_entries e join journal_lines l on l.entry_id=e.id where e.status='posted' group by e.id having sum(l.debit) <> sum(l.credit)`)).rowCount).toBe(0);
    expect((await t.db.query(`select 1 from audit_events where action='cash.difference.flagged'`)).rowCount).toBeGreaterThan(1);
    // 6-7. a wrong entry is investigated and corrected with a reversal, not an edit
    const wrong = (await t.db.query(`select id from journal_entries where source_type='cash_difference' order by created_at limit 1`)).rows[0].id;
    const before = await bal('T53');
    const rev = await as(fm).post(`${F}/entries/${wrong}/reverse`, { date: today(), reason: 'Count error found on investigation' });
    expect(rev.status).toBe(200); expect(await bal('T53')).toBeLessThan(before);
    // 8. reports update
    const cf = (await as(acc1).get(`${F}/reports/cash-flow?from=${today().slice(0, 4)}-01-01&to=${today()}`)).body;
    expect(cf.bySource.map((x: any) => x.source_type)).toEqual(expect.arrayContaining(['cod_handover', 'refund_payout', 'cash_movement']));
    const tb = (await as(acc1).get(`${F}/reports/trial-balance?from=${today().slice(0, 4)}-01-01&to=${today()}`)).body; expect(tb.totals.debit).toBe(tb.totals.credit);
    expect((await as(acc1).get(`${F}/reports/balance-sheet?asOf=${today()}`)).body.balanced).toBe(true);
  });
});
