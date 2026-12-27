import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

// Chart codes, prices, quantities and the 10% tax below are TEST FIXTURES (invented), not Algerian rules.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const F = '/v1/admin/finance', P = '/v1/admin/procurement', today = () => new Date().toISOString().slice(0, 10);
const A: Record<string, string> = {};
let payer: string, ceo: string, fm: string, acc: string, req: string, head: string, officer: string, pmgr: string, recv: string, ap: string, combo: string, buyerRecv: string, reqBuyer: string;
let bankAcct: string, warehouse: string, item: string, supplier: string, seq = 0;
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
const bal = async (code: string) => Number((await t.db.query(`select coalesce(sum(l.debit-l.credit),0) as b from journal_lines l join journal_entries e on e.id=l.entry_id where e.status='posted' and l.account_id=$1`, [A[code]])).rows[0].b);
const processOutbox = async () => (await as(acc).post(`${F}/outbox/process`)).body as { posted: number; blocked: number };
const stockQty = async () => Number((await t.db.query('select coalesce(sum(qty),0) as q from stock_lots where item_id=$1', [item])).rows[0].q);
const poLine = async (poId: string, i: number) => (await t.db.query('select * from purchase_order_lines where po_id=$1 order by description', [poId])).rows[i];

/** An approved purchase request: 10 x item @100 (1000) + 1 expense @500 = 1500, ordered from `supplier` at 105 x 10 + 450 = 1500. */
async function orderedPo(opts: { issue?: boolean; buyer?: string } = {}) {
  const buyer = opts.buyer ?? officer;
  const pr = await as(req).post(`${P}/requests`, { justification: 'Restock kitchen supplies', lines: [{ itemId: item, description: 'A item', qty: 10, estUnitPrice: 100 }, { expenseAccountId: A.X62, description: 'B service', qty: 1, estUnitPrice: 500 }] });
  expect(pr.status).toBe(201);
  const sub = await as(req).post(`${P}/requests/${pr.body.id}/submit`); expect(sub.status).toBe(200);
  expect((await decide(head, sub.body.approvalId)).body.status).toBe('approved');
  const lines = (await t.db.query('select id, description from purchase_request_lines where pr_id=$1 order by description', [pr.body.id])).rows;
  const po = await as(buyer).post(`${P}/orders`, { prId: pr.body.id, supplierId: supplier, expectedDate: today(), lines: [{ prLineId: lines[0].id, qty: 10, unitPrice: 105 }, { prLineId: lines[1].id, qty: 1, unitPrice: 450 }] });
  expect(po.status).toBe(201);
  if (opts.issue !== false) expect((await as(buyer).post(`${P}/orders/${po.body.id}/issue`)).status).toBe(200);
  return { prId: pr.body.id as string, poId: po.body.id as string, total: po.body.total as string };
}
const invoice = (tok: string, poId: string, no: string, lines: object[], extra: object = {}) => as(tok).post(`${P}/invoices`, { poId, invoiceNo: no, invoiceDate: today(), lines, ...extra });

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  const users: [string, string][] = [['fm', 'finance_manager'], ['acc', 'accountant'], ['req', 'department_requester'], ['head', 'department_head'], ['officer', 'procurement_officer'], ['pmgr', 'procurement_manager'], ['recv', 'warehouse_receiver'], ['ap', 'ap_clerk']];
  for (const [u, r] of users) await seedUser(t.db, t.boot, `${u}@test.dz`, r);
  const multi = async (email: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, email); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); return login(email); };
  combo = await multi('combo@test.dz', ['ap_clerk', 'finance_manager']);
  payer = await multi('payer@test.dz', ['finance_manager']);                       // a second finance manager who approved nothing           // can record AND approve/pay: used to prove separation of duties
  buyerRecv = await multi('buyerrecv@test.dz', ['procurement_officer', 'warehouse_receiver']); // can order AND receive
  reqBuyer = await multi('reqbuyer@test.dz', ['department_requester', 'procurement_officer']); // can request AND order
  [fm, acc, req, head, officer, pmgr, recv, ap] = await Promise.all(['fm', 'acc', 'req', 'head', 'officer', 'pmgr', 'recv', 'ap'].map(u => login(`${u}@test.dz`)));
  for (const [c, n, ty] of [['B10', 'Bank', 'asset'], ['E30', 'Equity', 'equity'], ['I14', 'Inventory', 'asset'], ['L21', 'Goods received not invoiced', 'liability'], ['L22', 'Supplier payable', 'liability'], ['A15', 'Input tax', 'asset'], ['X61', 'Price variance', 'expense'], ['X62', 'Services expense', 'expense']]) A[c] = (await as(fm).post(`${F}/accounts`, { code: c, name: n, type: ty })).body.id;
  for (const [k, c] of [['goods_received_not_invoiced', 'L21'], ['supplier_payable', 'L22'], ['input_tax_receivable', 'A15'], ['purchase_price_variance', 'X61']]) await as(fm).put(`${F}/mappings/${k}`, { accountId: A[c] }); // inventory_asset left unmapped on purpose
  bankAcct = (await as(fm).post(`${F}/banks`, { name: 'Bank', accountId: A.B10 })).body.id; void bankAcct;
  const fund = await as(acc).post(`${F}/entries`, { date: today(), memo: 'Opening bank', lines: [{ accountId: A.B10, debit: 50000 }, { accountId: A.E30, credit: 50000 }] }); await as(fm).post(`${F}/entries/${fund.body.id}/post`);
  warehouse = (await as(ceo).post('/v1/admin/inventory/warehouses', { code: 'WH1', name: 'Main' })).body.id;
  item = (await as(ceo).post('/v1/admin/inventory/items', { sku: 'RICE', name: 'Rice' })).body.id;
});
afterAll(async () => { await t.app.close(); });

describe('suppliers', () => {
  it('start pending, cannot be used for orders, and need someone other than the creator to approve', async () => {
    const s = await as(officer).post(`${P}/suppliers`, { name: 'Supplier One', taxId: 'TX-1', bankAccount: '00799999000123456789' });
    expect(s.status).toBe(201); expect(s.body.status).toBe('pending'); supplier = s.body.id;
    expect((await as(officer).post(`${P}/suppliers`, { name: 'Dup', taxId: 'TX-1' })).body.code).toBe('supplier_exists');
    expect((await as(officer).post(`${P}/suppliers/${supplier}/decision`, { decision: 'approved' })).status).toBe(403); // no approve permission
    const own = await as(ceo).post(`${P}/suppliers`, { name: 'CEO supplier' });
    expect((await as(ceo).post(`${P}/suppliers/${own.body.id}/decision`, { decision: 'approved' })).body.code).toBe('separation_of_duties');
    expect((await as(pmgr).post(`${P}/suppliers/${supplier}/decision`, { decision: 'suspended', reason: 'too early to suspend' })).status).toBe(409);
    expect((await as(pmgr).post(`${P}/suppliers/${supplier}/decision`, { decision: 'approved' })).body.status).toBe('approved');
  });
  it('shows the bank account in full only to people who manage suppliers (and audits that view)', async () => {
    expect((await as(ap).get(`${P}/suppliers/${supplier}`)).body.bank_account).toBe('••••6789');
    expect((await as(officer).get(`${P}/suppliers/${supplier}`)).body.bank_account).toBe('00799999000123456789');
    expect(Number((await t.db.query(`select count(*)::int as n from audit_events where action='supplier.bank_viewed'`)).rows[0].n)).toBe(1);
    expect((await t.db.query('select bank_account_enc from suppliers where id=$1', [supplier])).rows[0].bank_account_enc).not.toContain('0079999');
  });
  it('an unapproved supplier cannot receive an order', async () => {
    const s = await as(officer).post(`${P}/suppliers`, { name: 'Pending Supplier' });
    const pr = await as(req).post(`${P}/requests`, { justification: 'Test pending supplier', lines: [{ expenseAccountId: A.X62, description: 'Test line', qty: 1, estUnitPrice: 10 }] });
    const sub = await as(req).post(`${P}/requests/${pr.body.id}/submit`); await decide(head, sub.body.approvalId);
    const line = (await t.db.query('select id from purchase_request_lines where pr_id=$1', [pr.body.id])).rows[0].id;
    expect((await as(officer).post(`${P}/orders`, { prId: pr.body.id, supplierId: s.body.id, lines: [{ prLineId: line, qty: 1, unitPrice: 10 }] })).body.code).toBe('supplier_not_approved');
  });
});

describe('purchase requests and orders', () => {
  it('requesters and buyers can pick expense accounts (codes and names only); receivers cannot', async () => {
    for (const tok of [req, officer]) { const r = await as(tok).get('/v1/admin/finance/accounts/postable'); expect(r.status).toBe(200); expect(Object.keys(r.body[0] ?? { code: 1, id: 1, name: 1, type: 1 }).sort()).toEqual(['code', 'id', 'name', 'type']); }
    expect((await as(recv).get('/v1/admin/finance/accounts/postable')).status).toBe(403);
  });
  it('a request needs its approver, cannot be approved by its requester, and its lines freeze after submit', async () => {
    const pr = await as(req).post(`${P}/requests`, { justification: 'Need rice for the kitchen', lines: [{ itemId: item, description: 'Rice', qty: 5, estUnitPrice: 100 }] });
    expect((await as(req).post(`${P}/requests`, { justification: 'Bad line', lines: [{ itemId: item, expenseAccountId: A.X62, description: 'Test line', qty: 1, estUnitPrice: 1 }] })).body.code).toBe('line_destination_invalid');
    const sub = await as(req).post(`${P}/requests/${pr.body.id}/submit`); expect(sub.body.status).toBe('pending_approval');
    expect((await decide(req, sub.body.approvalId)).status).toBe(403);
    await expect(t.db.query(`insert into purchase_request_lines(pr_id,item_id,description,qty,est_unit_price) values ($1,$2,'late',1,1)`, [pr.body.id, item])).rejects.toThrow(/frozen/);
    expect((await decide(head, sub.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await t.db.query('select status from purchase_requests where id=$1', [pr.body.id])).rows[0].status).toBe('rejected');
  });
  it('above 100,000 a second approver is required', async () => {
    const pr = await as(req).post(`${P}/requests`, { justification: 'Large equipment purchase', lines: [{ expenseAccountId: A.X62, description: 'Big', qty: 1, estUnitPrice: 150000 }] });
    const sub = await as(req).post(`${P}/requests/${pr.body.id}/submit`);
    expect((await decide(head, sub.body.approvalId)).body.status).toBe('pending');
    expect((await decide(head, sub.body.approvalId)).status).toBe(403);         // the same person cannot be both levels
    expect((await decide(ceo, sub.body.approvalId)).body.status).toBe('approved');
    expect((await t.db.query('select status from purchase_requests where id=$1', [pr.body.id])).rows[0].status).toBe('approved');
  });
  it('whoever requested cannot also place the order; an order cannot exceed the approved request', async () => {
    const pr = await as(reqBuyer).post(`${P}/requests`, { justification: 'Own request test', lines: [{ expenseAccountId: A.X62, description: 'Test line', qty: 1, estUnitPrice: 100 }] });
    const sub = await as(reqBuyer).post(`${P}/requests/${pr.body.id}/submit`); await decide(head, sub.body.approvalId);
    const line = (await t.db.query('select id from purchase_request_lines where pr_id=$1', [pr.body.id])).rows[0].id;
    expect((await as(reqBuyer).post(`${P}/orders`, { prId: pr.body.id, supplierId: supplier, lines: [{ prLineId: line, qty: 1, unitPrice: 100 }] })).body.code).toBe('separation_of_duties');
    expect((await as(officer).post(`${P}/orders`, { prId: pr.body.id, supplierId: supplier, lines: [{ prLineId: line, qty: 1, unitPrice: 100.01 }] })).body.code).toBe('po_exceeds_request');
    expect((await as(officer).post(`${P}/orders`, { prId: pr.body.id, supplierId: supplier, lines: [{ prLineId: line, qty: 2, unitPrice: 10 }] })).body.code).toBe('qty_exceeds_request');
    const ok = await as(officer).post(`${P}/orders`, { prId: pr.body.id, supplierId: supplier, lines: [{ prLineId: line, qty: 1, unitPrice: 100 }] }); expect(ok.status).toBe(201);
    expect((await as(officer).post(`${P}/orders`, { prId: pr.body.id, supplierId: supplier, lines: [{ prLineId: line, qty: 1, unitPrice: 100 }] })).body.code).toBe('pr_already_ordered');
    expect((await as(officer).post(`${P}/orders/${ok.body.id}/cancel`, { reason: 'changed our mind' })).body.status).toBe('cancelled'); // request is orderable again
    expect((await t.db.query('select status from purchase_requests where id=$1', [pr.body.id])).rows[0].status).toBe('approved');
  });
  it('an issued order cannot be edited in the database', async () => {
    const o = await orderedPo();
    await expect(t.db.query('update purchase_order_lines set unit_price = 1 where po_id=$1', [o.poId])).rejects.toThrow(/frozen/);
    await expect(t.db.query('delete from purchase_order_lines where po_id=$1', [o.poId])).rejects.toThrow(/frozen/);
  });
});

describe('Scenario C: request -> order -> receipt -> invoice -> approval -> payment', () => {
  let po: { prId: string; poId: string; total: string }, grn1: string, inv1: string, inv2: string;
  it('orders 10 of the item at 105 plus a 450 service (total 1500)', async () => { po = await orderedPo(); expect(po.total).toBe('1500.00'); });

  it('a receipt puts accepted stock in inventory at the order price and queues accounting; rejected goods are not stocked', async () => {
    const l = (await t.db.query('select id, description from purchase_order_lines where po_id=$1 order by description', [po.poId])).rows;
    expect((await as(officer).post(`${P}/receipts`, { poId: po.poId, warehouseId: warehouse, lines: [{ poLineId: l[0].id, qtyAccepted: 8 }] })).status).toBe(403);     // no receive permission
    const own = await orderedPo({ buyer: buyerRecv }); const ol = (await t.db.query('select id from purchase_order_lines where po_id=$1 order by description', [own.poId])).rows;
    expect((await as(buyerRecv).post(`${P}/receipts`, { poId: own.poId, warehouseId: warehouse, lines: [{ poLineId: ol[0].id, qtyAccepted: 8 }] })).body.code).toBe('separation_of_duties'); // the buyer cannot confirm own delivery
    expect((await as(recv).post(`${P}/receipts`, { poId: po.poId, warehouseId: warehouse, lines: [{ poLineId: l[0].id, qtyAccepted: 10, qtyRejected: 1 }] })).body.code).toBe('receipt_exceeds_order');
    const r = await as(recv).post(`${P}/receipts`, { poId: po.poId, warehouseId: warehouse, lines: [{ poLineId: l[0].id, qtyAccepted: 8, qtyRejected: 1 }] });
    expect(r.status).toBe(201); expect(r.body.poStatus).toBe('partially_received'); grn1 = r.body.id;
    expect(await stockQty()).toBe(8);
    expect((await t.db.query(`select unit_cost::text as c from stock_lots where item_id=$1`, [item])).rows.map((r: any) => Number(r.c))).toEqual([105]);
    expect((await t.db.query(`select count(*)::int as n from stock_movements where ref_type='goods_receipt' and ref_id=$1`, [grn1])).rows[0].n).toBe(1);
    expect((await t.db.query('select received_qty::text as r, rejected_qty::text as j from purchase_order_lines where id=$1', [l[0].id])).rows[0]).toEqual({ r: '8.000', j: '1.000' });
    await expect(t.db.query('update goods_receipt_lines set qty_accepted = 99 where grn_id=$1', [grn1])).rejects.toThrow();  // receipts are immutable
    expect((await t.db.query(`select status from finance_outbox where type='goods_receipt' and ref_id=$1`, [grn1])).rows[0].status).toBe('pending');
  });

  it('an unmapped inventory account blocks that receipt visibly; once mapped it posts Dr inventory / Cr goods-received-not-invoiced', async () => {
    expect(await processOutbox()).toEqual({ posted: 0, blocked: 1 });
    expect((await t.db.query(`select blocked_reason from finance_outbox where ref_id=$1`, [grn1])).rows[0].blocked_reason).toBe('accounting_not_configured:inventory_asset');
    await as(fm).put(`${F}/mappings/inventory_asset`, { accountId: A.I14 });
    expect(await processOutbox()).toEqual({ posted: 1, blocked: 0 });
    expect(await bal('I14')).toBe(840); expect(await bal('L21')).toBe(-840);
  });

  it('a matched invoice is recorded; the same number (any spelling) is refused as a duplicate', async () => {
    const l = (await t.db.query('select id from purchase_order_lines where po_id=$1 order by description', [po.poId])).rows;
    expect((await invoice(combo, po.poId, 'INV-001', [{ poLineId: l[0].id, qty: 8, unitPrice: 105 }], { tax: 84 })).status).toBe(201);
    inv1 = (await as(ap).get(`${P}/invoices?status=matched`)).body[0].id;
    const i = (await as(ap).get(`${P}/invoices/${inv1}`)).body; expect(i.total).toBe('924.00'); expect(i.status).toBe('matched');
    expect((await invoice(combo, po.poId, ' inv 001 ', [{ poLineId: l[0].id, qty: 1, unitPrice: 105 }])).body.code).toBe('duplicate_invoice');
    expect((await poLine(po.poId, 0)).invoiced_qty).toBe('8.000');
  });

  it('cannot be submitted while the order has unposted receipts', async () => {
    const l = (await t.db.query('select id from purchase_order_lines where po_id=$1 order by description', [po.poId])).rows;
    expect((await as(recv).post(`${P}/receipts`, { poId: po.poId, warehouseId: warehouse, lines: [{ poLineId: l[1].id, qtyAccepted: 1 }] })).status).toBe(201); // the service line
    expect((await as(ap).post(`${P}/invoices/${inv1}/submit`)).body.code).toBe('receipt_not_posted');
    expect(await processOutbox()).toEqual({ posted: 1, blocked: 0 });
    expect(await bal('X62')).toBe(450); expect(await bal('L21')).toBe(-1290);
  });

  it('whoever recorded the invoice cannot approve it, even when someone else submitted it; a finance approver can', async () => {
    const sub = await as(ap).post(`${P}/invoices/${inv1}/submit`); expect(sub.body.status).toBe('pending_approval');
    expect((await decide(combo, sub.body.approvalId)).body.code).toBe('separation_of_duties');
    expect((await decide(fm, sub.body.approvalId)).body.status).toBe('approved');
    expect((await as(ap).get(`${P}/invoices/${inv1}`)).body.status).toBe('approved');
    // Dr GRNI 840, Dr input tax 84, Cr supplier payable 924 (party = supplier)
    expect(await bal('L21')).toBe(-450); expect(await bal('A15')).toBe(84); expect(await bal('L22')).toBe(-924);
    const line = (await t.db.query(`select party_type, party_id from journal_lines where account_id=$1`, [A.L22])).rows[0]; expect(line).toEqual({ party_type: 'supplier', party_id: supplier });
  });

  it('payment: needs the pay permission, a payer who did not record the invoice, a real bank account; and happens once', async () => {
    const pay = (tok: string) => as(tok).post(`${P}/invoices/${inv1}/pay`, { method: 'bank', sourceAccountId: A.B10, reference: 'TRF-1' });
    expect((await pay(ap)).status).toBe(403);
    expect((await pay(combo)).body.code).toBe('separation_of_duties');
    expect((await pay(fm)).body.code).toBe('separation_of_duties');                                 // fm approved this invoice
    expect((await as(payer).post(`${P}/invoices/${inv1}/pay`, { method: 'bank', sourceAccountId: A.I14, reference: 'TRF-X' })).body.code).toBe('wrong_payment_source');
    const ok = await pay(payer); expect(ok.body.status).toBe('paid');
    expect(await bal('B10')).toBe(50000 - 924); expect(await bal('L22')).toBe(0);
    expect((await pay(payer)).body.code).toBe('invoice_not_approved');
    expect((await t.db.query('select amount::text as a from supplier_payments where invoice_id=$1', [inv1])).rows[0].a).toBe('924.00');
    await expect(t.db.query('delete from supplier_payments where invoice_id=$1', [inv1])).rejects.toThrow();
  });

  it('a price above the order price is held, reserves nothing, and needs an override approver; then it posts the variance', async () => {
    const l = (await t.db.query('select id from purchase_order_lines where po_id=$1 order by description', [po.poId])).rows;
    expect((await as(recv).post(`${P}/receipts`, { poId: po.poId, warehouseId: warehouse, lines: [{ poLineId: l[0].id, qtyAccepted: 1 }] })).body.poStatus).toBe('received');
    expect(await processOutbox()).toEqual({ posted: 1, blocked: 0 });
    const r = await invoice(ap, po.poId, 'INV-002', [{ poLineId: l[0].id, qty: 1, unitPrice: 110 }, { poLineId: l[1].id, qty: 1, unitPrice: 450 }]);
    expect(r.body.status).toBe('on_hold'); expect(r.body.reasons.map((x: any) => x.code)).toEqual(['price_variance']); inv2 = r.body.id;
    expect((await poLine(po.poId, 0)).invoiced_qty).toBe('8.000');                                 // nothing reserved while held
    expect((await as(ap).post(`${P}/invoices/${inv2}/submit`)).body.code).toBe('invoice_not_matched');
    const ex = await as(ap).post(`${P}/invoices/${inv2}/exception`, { reason: 'Supplier raised the price, agreed by phone' }); expect(ex.status).toBe(200);
    expect((await as(ap).post(`${P}/invoices/${inv2}/exception`, { reason: 'again please' })).body.code).toBe('exception_already_requested');
    expect((await decide(fm, ex.body.approvalId)).status).toBe(403);                               // finance approver lacks the override permission
    expect((await decide(pmgr, ex.body.approvalId)).body.status).toBe('approved');
    expect((await poLine(po.poId, 0)).invoiced_qty).toBe('9.000');                                 // reserved now
    const sub = await as(ap).post(`${P}/invoices/${inv2}/submit`); expect((await decide(fm, sub.body.approvalId)).body.status).toBe('approved');
    expect(await bal('X61')).toBe(5); expect(await bal('L21')).toBe(0); expect(await bal('L22')).toBe(-560);   // GRNI cleared exactly; the 5 difference is price variance
    expect(await bal('I14')).toBe(945); // 9 accepted x 105
  });

  it('a quantity above what was received is held and CANNOT be overridden; a voided invoice frees its number', async () => {
    const l = (await t.db.query('select id from purchase_order_lines where po_id=$1 order by description', [po.poId])).rows;
    const q = await invoice(ap, po.poId, 'INV-003', [{ poLineId: l[0].id, qty: 2, unitPrice: 105 }]);
    expect(q.body.status).toBe('on_hold'); expect(q.body.reasons[0].code).toBe('quantity_exceeds_received');
    expect((await as(ap).post(`${P}/invoices/${q.body.id}/exception`, { reason: 'please accept anyway' })).body.code).toBe('quantity_not_overridable');
    // same supplier, same total, same date, different number: possible duplicate until the clerk confirms
    expect((await invoice(ap, po.poId, 'INV-004', [{ poLineId: l[0].id, qty: 2, unitPrice: 105 }])).body.code).toBe('possible_duplicate_invoice');
    const confirmed = await invoice(ap, po.poId, 'INV-004', [{ poLineId: l[0].id, qty: 2, unitPrice: 105 }], { confirmNotDuplicate: true }); expect(confirmed.status).toBe(201);
    expect((await as(ap).post(`${P}/invoices/${q.body.id}/void`, { reason: 'wrong quantity' })).body.status).toBe('void');
    expect((await invoice(ap, po.poId, 'INV-003', [{ poLineId: l[0].id, qty: 1, unitPrice: 105 }], { confirmNotDuplicate: true })).status).toBe(201);
    expect((await as(ap).post(`${P}/invoices/${inv1}/void`, { reason: 'trying to void a paid one' })).body.code).toBe('invoice_locked');
  });

  it('a rejected invoice gives its quantity back so the delivery can be invoiced again', async () => {
    const o = await orderedPo(); const l = (await t.db.query('select id from purchase_order_lines where po_id=$1 order by description', [o.poId])).rows;
    await as(recv).post(`${P}/receipts`, { poId: o.poId, warehouseId: warehouse, lines: [{ poLineId: l[0].id, qtyAccepted: 10 }, { poLineId: l[1].id, qtyAccepted: 1 }] }); await processOutbox();
    const lines = [{ poLineId: l[0].id, qty: 10, unitPrice: 105 }, { poLineId: l[1].id, qty: 1, unitPrice: 450 }];
    const a = await invoice(ap, o.poId, 'R-1', lines); expect(a.body.status).toBe('matched'); expect((await poLine(o.poId, 0)).invoiced_qty).toBe('10.000');
    expect((await invoice(ap, o.poId, 'R-2', lines, { confirmNotDuplicate: true })).body.status).toBe('on_hold');                  // nothing left to invoice
    const sub = await as(ap).post(`${P}/invoices/${a.body.id}/submit`);
    expect((await decide(fm, sub.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await poLine(o.poId, 0)).invoiced_qty).toBe('0.000');
    expect((await invoice(ap, o.poId, 'R-3', lines, { confirmNotDuplicate: true })).body.status).toBe('matched');
  });

  it('reports: supplier balance and ageing come from the invoices and the ledger and agree', async () => {
    const bals = (await as(fm).get(`${P}/reports/supplier-balances`)).body; expect(bals.find((b: any) => b.supplier_id === supplier).owed).toBe('560.00');
    const ag = (await as(fm).get(`${P}/reports/ap-aging?asOf=${new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10)}`)).body;
    expect(ag.buckets.d31_60).toBe('560.00'); expect(ag.total).toBe('560.00');
    const perf = (await as(fm).get(`${P}/reports/supplier-performance`)).body.find((p: any) => p.supplier_id === supplier);
    expect(Number(perf.rejected_qty)).toBe(1); expect(Number(perf.price_variance)).toBe(5);
    expect((await as(ap).get(`${P}/reports/supplier-balances`)).status).toBe(200);
  });

  it('every step left an audit record', async () => {
    for (const a of ['purchase_request.created', 'purchase_order.created', 'purchase_order.issued', 'goods_receipt.created', 'supplier_invoice.recorded', 'supplier_invoice.paid', 'approval.approved', 'journal.posted', 'supplier.approved'])
      expect(Number((await t.db.query('select count(*)::int as n from audit_events where action=$1', [a])).rows[0].n), a).toBeGreaterThan(0);
  });
});
