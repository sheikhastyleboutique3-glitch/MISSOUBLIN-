import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const day = (off: number) => new Date(Date.now() + off * 86400000).toISOString().slice(0, 10);
const I = '/v1/admin/inventory';

let ceo: string, ceo2: string, controller: string, mgrA: string, clerkB: string, hr: string;
let branchA: string, branchB: string, whC: string, whA: string, whB: string, locA: string, locB: string;
let flour: string, milk: string, soap: string; // flour: plain, milk: batch+expiry, soap: plain
const qtyOf = async (wh: string, item: string) => Number((await t.db.query('select coalesce(sum(qty),0) as q from stock_lots where warehouse_id=$1 and item_id=$2', [wh, item])).rows[0].q);
const approve = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'checked' });

beforeAll(async () => {
  t = await setup();
  ceo = await login('ceo@test.dz');
  await seedUser(t.db, t.boot, 'ceo2@test.dz', 'ceo'); ceo2 = await login('ceo2@test.dz');
  await seedUser(t.db, t.boot, 'ctrl@test.dz', 'inventory_controller'); controller = await login('ctrl@test.dz');
  await seedUser(t.db, t.boot, 'hr@test.dz', 'hr'); hr = await login('hr@test.dz');
  branchA = (await as(ceo).post('/v1/branches', { code: 'ALG', name: 'Alger' })).body.id;
  branchB = (await as(ceo).post('/v1/branches', { code: 'ORN', name: 'Oran' })).body.id;
  await seedUser(t.db, t.boot, 'mgra@test.dz', 'warehouse_manager', { type: 'branch', id: branchA }); mgrA = await login('mgra@test.dz');
  await seedUser(t.db, t.boot, 'clerkb@test.dz', 'warehouse_clerk', { type: 'branch', id: branchB }); clerkB = await login('clerkb@test.dz');
  whC = (await as(controller).post(`${I}/warehouses`, { code: 'CENTRAL', name: 'Central' })).body.id;
  whA = (await as(controller).post(`${I}/warehouses`, { code: 'WH-A', name: 'Alger', branchId: branchA })).body.id;
  whB = (await as(controller).post(`${I}/warehouses`, { code: 'WH-B', name: 'Oran', branchId: branchB })).body.id;
  locA = (await as(controller).post(`${I}/warehouses/${whA}/locations`, { code: 'A1' })).body.id;
  locB = (await as(controller).post(`${I}/warehouses/${whB}/locations`, { code: 'B1' })).body.id;
  flour = (await as(controller).post(`${I}/items`, { sku: 'flour', name: 'Flour 25kg', unit: 'kg', barcode: '6130000000011' })).body.id;
  milk = (await as(controller).post(`${I}/items`, { sku: 'milk', name: 'Milk 1L', trackExpiry: true })).body.id;
  soap = (await as(controller).post(`${I}/items`, { sku: 'soap', name: 'Soap' })).body.id;
});
afterAll(async () => { await t.app.close(); });

describe('master data and branch access', () => {
  it('only inventory managers create warehouses and items; duplicates are refused', async () => {
    expect((await as(mgrA).post(`${I}/warehouses`, { code: 'X1', name: 'nope' })).status).toBe(403);
    expect((await as(mgrA).post(`${I}/items`, { sku: 'zzz', name: 'nope' })).status).toBe(403);
    expect((await as(controller).post(`${I}/warehouses`, { code: 'WH-A', name: 'dup' })).body.code).toBe('duplicate_warehouse');
    expect((await as(controller).post(`${I}/items`, { sku: 'FLOUR', name: 'dup' })).body.code).toBe('duplicate_item'); // SKU is case-insensitive
    expect((await as(controller).post(`${I}/items`, { sku: 'other', name: 'dup', barcode: '6130000000011' })).body.code).toBe('duplicate_item');
    expect((await as(hr).get(`${I}/warehouses`)).status).toBe(403);
  });
  it('finds an item by barcode', async () => {
    expect((await as(clerkB).get(`${I}/items/barcode/6130000000011`)).body.sku).toBe('FLOUR');
    expect((await as(clerkB).get(`${I}/items/barcode/000`)).status).toBe(404);
  });
  it('branch roles see and use only their own branch warehouses; the central one needs company scope', async () => {
    expect((await as(mgrA).get(`${I}/warehouses`)).body.map((w: any) => w.code)).toEqual(['WH-A']);
    expect((await as(ceo).get(`${I}/warehouses`)).body).toHaveLength(3);
    const rc = (wh: string) => ({ warehouseId: wh, itemId: soap, qty: 1, unitCost: 10, reason: 'access test' });
    expect((await as(mgrA).post(`${I}/receipts`, rc(whB))).status).toBe(403);
    expect((await as(mgrA).post(`${I}/receipts`, rc(whC))).status).toBe(403);
    expect((await as(clerkB).post(`${I}/receipts`, rc(whA))).status).toBe(403);
    expect((await as(mgrA).get(`${I}/warehouses/${whB}/stock`)).status).toBe(403);
    expect((await as(clerkB).post(`${I}/receipts`, rc(whB))).status).toBe(201);
    await as(clerkB).post(`${I}/issues`, { warehouseId: whB, itemId: soap, qty: 1, reason: 'cleanup test' });
  });
});

describe('receipts, issues (FEFO) and transfers', () => {
  it('requires batch/expiry for tracked items, rejects expired goods and foreign locations', async () => {
    const base = { warehouseId: whA, itemId: milk, qty: 10, unitCost: 100, reason: 'purchase' };
    expect((await as(mgrA).post(`${I}/receipts`, base)).body.code).toBe('batch_required');
    expect((await as(mgrA).post(`${I}/receipts`, { ...base, batchNo: 'L1' })).body.code).toBe('expiry_required');
    expect((await as(mgrA).post(`${I}/receipts`, { ...base, batchNo: 'L0', expiresOn: day(-1) })).body.code).toBe('already_expired');
    expect((await as(mgrA).post(`${I}/receipts`, { ...base, batchNo: 'L1', expiresOn: day(30), locationId: locB })).body.code).toBe('unknown_location');
    expect((await as(mgrA).post(`${I}/receipts`, { ...base, qty: 0 })).status).toBe(400);
  });
  it('merges identical lots and keeps different cost, batch or expiry apart', async () => {
    const r = (qty: number, cost: number, batch: string, exp: string) => as(mgrA).post(`${I}/receipts`, { warehouseId: whA, itemId: milk, qty, unitCost: cost, batchNo: batch, expiresOn: exp, locationId: locA, reason: 'purchase' });
    const a = await r(10, 100, 'M1', day(20)); const b = await r(5, 100, 'M1', day(20));
    expect(a.body.lotId).toBe(b.body.lotId);
    await r(10, 120, 'M2', day(5));      // earlier expiry, different cost
    await r(7, 100, 'M3', day(60));
    expect((await t.db.query('select count(*)::int as n from stock_lots where warehouse_id=$1 and item_id=$2', [whA, milk])).rows[0].n).toBe(3);
    expect(await qtyOf(whA, milk)).toBe(32);
  });
  it('issues the earliest-expiring lot first, across lots, skipping expired lots, and records who/why', async () => {
    await t.db.query(`insert into stock_lots(warehouse_id,item_id,batch_no,expires_on,unit_cost,qty) values ($1,$2,'OLD',current_date - 3,50,4)`, [whA, milk]);
    const r = await as(mgrA).post(`${I}/issues`, { warehouseId: whA, itemId: milk, qty: 14, reason: 'kitchen order 17' });
    expect(r.status).toBe(201);
    expect(r.body.consumed.map((c: any) => [c.batchNo, c.qty])).toEqual([['M2', '10.000'], ['M1', '4.000']]); // M2 (5 days) then M1 (20 days); OLD is expired and untouched
    const old = (await t.db.query(`select qty::text from stock_lots where batch_no='OLD'`)).rows[0].qty; expect(old).toBe('4.000');
    const mv = (await as(mgrA).get(`${I}/movements?warehouseId=${whA}&itemId=${milk}`)).body.filter((m: any) => m.kind === 'issue');
    expect(mv).toHaveLength(2); expect(mv[0]).toMatchObject({ reason: 'kitchen order 17', from_warehouse_id: whA });
    expect(mv[0].user_id).toBeTruthy();
  });
  it('refuses to issue more than is available and changes nothing', async () => {
    const before = await qtyOf(whA, milk);
    const r = await as(mgrA).post(`${I}/issues`, { warehouseId: whA, itemId: milk, qty: 1000, reason: 'too much' });
    expect(r.status).toBe(409); expect(r.body.code).toBe('insufficient_stock');
    expect(await qtyOf(whA, milk)).toBe(before);
    expect((await as(mgrA).post(`${I}/issues`, { warehouseId: whA, itemId: milk, qty: 1, reason: 'ab' })).status).toBe(400); // reason too short
  });
  it('transfers keep batch, expiry and cost, conserve the total, and need access to both warehouses', async () => {
    const total = (await qtyOf(whA, milk)) + (await qtyOf(whB, milk));
    expect((await as(mgrA).post(`${I}/transfers`, { fromWarehouseId: whA, toWarehouseId: whB, itemId: milk, qty: 3, reason: 'restock Oran' })).status).toBe(403);
    expect((await as(ceo).post(`${I}/transfers`, { fromWarehouseId: whA, toWarehouseId: whA, itemId: milk, qty: 3, reason: 'same place' })).body.code).toBe('same_warehouse');
    const r = await as(ceo).post(`${I}/transfers`, { fromWarehouseId: whA, toWarehouseId: whB, toLocationId: locB, itemId: milk, qty: 3, reason: 'restock Oran' });
    expect(r.status).toBe(201);
    expect((await qtyOf(whA, milk)) + (await qtyOf(whB, milk))).toBe(total);
    const moved = (await t.db.query('select batch_no, expires_on::text, unit_cost::text, qty::text from stock_lots where warehouse_id=$1 and item_id=$2', [whB, milk])).rows;
    expect(moved).toEqual([{ batch_no: 'M1', expires_on: day(20), unit_cost: '100.0000', qty: '3.000' }]);
    const kinds = (await t.db.query(`select kind from stock_movements where reason='restock Oran' order by id`)).rows.map((x: any) => x.kind);
    expect(kinds).toEqual(['transfer_out', 'transfer_in']);
  });
  it('a failed transfer leaves both warehouses untouched', async () => {
    const a = await qtyOf(whA, milk), b = await qtyOf(whB, milk);
    expect((await as(ceo).post(`${I}/transfers`, { fromWarehouseId: whA, toWarehouseId: whB, itemId: milk, qty: 9999, reason: 'impossible' })).status).toBe(409);
    expect([await qtyOf(whA, milk), await qtyOf(whB, milk)]).toEqual([a, b]);
  });
  it('the last unit can only be issued once', async () => {
    await as(ceo).post(`${I}/receipts`, { warehouseId: whC, itemId: soap, qty: 1, unitCost: 80, reason: 'single unit' });
    expect((await as(ceo).post(`${I}/issues`, { warehouseId: whC, itemId: soap, qty: 1, reason: 'first taker' })).status).toBe(201);
    expect((await as(ceo).post(`${I}/issues`, { warehouseId: whC, itemId: soap, qty: 1, reason: 'second taker' })).status).toBe(409);
  });
  it('the database refuses negative stock and any change to movement history', async () => {
    await expect(t.db.query('update stock_lots set qty = -1 where id = (select id from stock_lots limit 1)')).rejects.toThrow(/stock_lots_qty_check|check/i);
    await expect(t.db.query(`update stock_movements set reason='edited'`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`delete from stock_movements`)).rejects.toThrow(/append-only/);
  });
  it('valuation uses each lot at its own receipt cost', async () => {
    const expected = (await t.db.query('select round(sum(qty*unit_cost),2)::text as v from stock_lots where qty>0')).rows[0].v;
    const v = (await as(ceo).get(`${I}/reports/valuation`)).body;
    expect(v.total).toBe(Number(expected).toFixed(2));
    expect((await as(mgrA).get(`${I}/reports/valuation`)).body.warehouses.map((w: any) => w.code)).toEqual(['WH-A']);
  });
});

describe('adjustments need approval', () => {
  let lot: string;
  beforeAll(async () => {
    await as(ceo).post(`${I}/receipts`, { warehouseId: whA, itemId: flour, qty: 100, unitCost: 2000, reason: 'purchase flour' });
    lot = (await t.db.query('select id from stock_lots where warehouse_id=$1 and item_id=$2', [whA, flour])).rows[0].id;
  });
  const req = (tok: string, b: object) => as(tok).post(`${I}/adjustments`, { warehouseId: whA, itemId: flour, reason: 'sacks torn in storage', ...b });

  it('validates the request shape', async () => {
    expect((await req(mgrA, { kind: 'damage', qtyDelta: -2 })).body.code).toBe('lot_required');
    expect((await req(mgrA, { kind: 'damage', qtyDelta: 2, lotId: lot })).body.code).toBe('damage_must_reduce');
    expect((await req(mgrA, { kind: 'correction', qtyDelta: 2 })).body.code).toBe('unit_cost_required');
    expect((await req(mgrA, { kind: 'damage', qtyDelta: -500, lotId: lot })).body.code).toBe('insufficient_stock');
    expect((await req(mgrA, { kind: 'damage', qtyDelta: 0, lotId: lot })).body.code).toBe('invalid_quantity');
    expect((await req(clerkB, { kind: 'damage', qtyDelta: -1, lotId: lot })).status).toBe(403); // no request permission, wrong branch
  });
  it('a small adjustment changes nothing until one approver (not the requester) approves it', async () => {
    const r = await req(mgrA, { kind: 'damage', qtyDelta: -5, lotId: lot }); // 5 x 2000 = 10,000 DZD
    expect(r.status).toBe(201); expect(await qtyOf(whA, flour)).toBe(100);
    expect(r.body.amount).toBe('10000.00');
    expect(r.body.branch_id).toBe(branchA);                           // decided by an approver who covers the Alger warehouse
    expect((await approve(mgrA, r.body.id)).status).toBe(403);       // requester lacks the approval permission
    expect(await qtyOf(whA, flour)).toBe(100);
    expect((await approve(controller, r.body.id)).body.status).toBe('approved');
    expect(await qtyOf(whA, flour)).toBe(95);
    const mv = (await t.db.query(`select kind, reason, user_id, ref_type, ref_id from stock_movements where ref_id=$1`, [r.body.id])).rows;
    expect(mv).toHaveLength(1); expect(mv[0]).toMatchObject({ kind: 'damage', ref_type: 'approval' }); expect(mv[0].reason).toContain('sacks torn');
    const mgrId = (await t.db.query(`select id from users where email='mgra@test.dz'`)).rows[0].id; expect(mv[0].user_id).toBe(mgrId);
  });
  it('a large adjustment needs two different approvers', async () => {
    const r = await req(mgrA, { kind: 'missing', qtyDelta: -40, lotId: lot }); // 80,000 DZD > 50,000
    expect((await approve(ceo, r.body.id)).body.status).toBe('pending');
    expect((await approve(ceo, r.body.id)).body.code).toBe('separation_of_duties'); // same person cannot approve both levels
    expect(await qtyOf(whA, flour)).toBe(95);
    expect((await approve(ceo2, r.body.id)).body.status).toBe('approved');
    expect(await qtyOf(whA, flour)).toBe(55);
  });
  it('a rejected adjustment changes nothing', async () => {
    const r = await req(mgrA, { kind: 'damage', qtyDelta: -1, lotId: lot });
    expect((await approve(controller, r.body.id, 'rejected')).body.status).toBe('rejected');
    expect(await qtyOf(whA, flour)).toBe(55);
  });
  it('if stock disappears before approval, the approval fails visibly and nothing is applied', async () => {
    const r = await req(mgrA, { kind: 'damage', qtyDelta: -20, lotId: lot }); // 40,000 DZD: one approver
    await as(mgrA).post(`${I}/issues`, { warehouseId: whA, itemId: flour, qty: 40, reason: 'bakery production' }); // leaves 15
    const d = await approve(controller, r.body.id);
    expect(d.status).toBe(409); expect(d.body.code).toBe('approval_apply_failed');
    const row = (await t.db.query('select status, failure from approval_requests where id=$1', [r.body.id])).rows[0];
    expect(row.status).toBe('failed'); expect(row.failure).toBeTruthy();
    expect(await qtyOf(whA, flour)).toBe(15);
  });
  it('a positive correction can add stock with an explicit cost', async () => {
    const r = await req(mgrA, { kind: 'correction', qtyDelta: 2, unitCost: 1500 });
    expect((await approve(controller, r.body.id)).body.status).toBe('approved');
    expect((await t.db.query('select qty::text from stock_lots where warehouse_id=$1 and item_id=$2 and unit_cost=1500', [whA, flour])).rows[0].qty).toBe('2.000');
  });
});

describe('stock counts', () => {
  const lotsOf = async (wh: string) => (await t.db.query('select l.id, l.qty::text, l.unit_cost::text, i.sku from stock_lots l join inventory_items i on i.id=l.item_id where l.warehouse_id=$1 and l.qty>0 order by i.sku, l.unit_cost', [wh])).rows;
  let countId: string;
  it('starts from a snapshot, allows one open count per warehouse, and needs every line counted', async () => {
    const c = await as(mgrA).post(`${I}/counts`, { warehouseId: whA }); expect(c.status).toBe(201); countId = c.body.id;
    expect((await as(mgrA).post(`${I}/counts`, { warehouseId: whA })).body.code).toBe('count_already_open');
    expect((await as(clerkB).post(`${I}/counts`, { warehouseId: whA })).status).toBe(403);
    const detail = (await as(mgrA).get(`${I}/counts/${countId}`)).body;
    expect(detail.lines.length).toBe((await lotsOf(whA)).length);
    expect((await as(mgrA).post(`${I}/counts/${countId}/submit`)).body.code).toBe('count_incomplete');
  });
  it('variances go to approval; the stock matches the count only after approval', async () => {
    const lots = await lotsOf(whA);
    const lines = lots.map((l: any, i: number) => ({ lotId: l.id, countedQty: i === 0 ? Number(l.qty) - 2 : Number(l.qty) }));
    expect((await as(mgrA).put(`${I}/counts/${countId}/lines`, { lines })).status).toBe(200);
    const s = await as(mgrA).post(`${I}/counts/${countId}/submit`);
    expect(s.body).toMatchObject({ status: 'submitted', variances: 1 });
    expect((await as(mgrA).put(`${I}/counts/${countId}/lines`, { lines })).body.code).toBe('count_not_open');
    const before = await qtyOf(whA, lots[0].sku === 'FLOUR' ? flour : milk);
    expect(Number((await t.db.query(`select amount from approval_requests where id=$1`, [s.body.approvalId])).rows[0].amount)).toBe(2 * Number(lots[0].unit_cost));
    expect((await approve(controller, s.body.approvalId)).body.status).toBe('approved');
    expect(await qtyOf(whA, lots[0].sku === 'FLOUR' ? flour : milk)).toBe(before - 2);
    expect((await as(mgrA).get(`${I}/counts/${countId}`)).body.status).toBe('reconciled');
    expect((await t.db.query(`select 1 from stock_movements where kind='count_adjust' and ref_id=$1`, [s.body.approvalId])).rowCount).toBe(1);
  });
  it('a count with no variance closes immediately; a rejected count changes nothing and frees the warehouse', async () => {
    const c1 = (await as(mgrA).post(`${I}/counts`, { warehouseId: whA })).body.id;
    const lots = await lotsOf(whA);
    await as(mgrA).put(`${I}/counts/${c1}/lines`, { lines: lots.map((l: any) => ({ lotId: l.id, countedQty: Number(l.qty) })) });
    expect((await as(mgrA).post(`${I}/counts/${c1}/submit`)).body).toEqual({ status: 'reconciled', variances: 0 });

    await as(ceo).post(`${I}/receipts`, { warehouseId: whA, itemId: soap, qty: 100, unitCost: 1000, reason: 'bulk soap purchase' }); // 100,000 DZD of stock
    const c2 = (await as(mgrA).post(`${I}/counts`, { warehouseId: whA })).body.id;
    const lots2 = await lotsOf(whA);
    const total = Number((await t.db.query('select sum(qty) as q from stock_lots where warehouse_id=$1', [whA])).rows[0].q);
    await as(mgrA).put(`${I}/counts/${c2}/lines`, { lines: lots2.map((l: any) => ({ lotId: l.id, countedQty: 0 })) });
    const s = await as(mgrA).post(`${I}/counts/${c2}/submit`);
    expect((await approve(ceo, s.body.approvalId)).body.status).toBe('pending'); // large variance: second level needed
    expect((await approve(ceo2, s.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await as(mgrA).get(`${I}/counts/${c2}`)).body.status).toBe('rejected');
    expect(Number((await t.db.query('select sum(qty) as q from stock_lots where warehouse_id=$1', [whA])).rows[0].q)).toBe(total);
    expect((await as(mgrA).post(`${I}/counts`, { warehouseId: whA })).status).toBe(201); // a new count can start
  });
  it('an open count can be cancelled with a reason', async () => {
    const open = (await t.db.query(`select id from stock_counts where warehouse_id=$1 and status='open'`, [whA])).rows[0].id;
    expect((await as(mgrA).post(`${I}/counts/${open}/cancel`, { reason: '' })).status).toBe(400);
    expect((await as(mgrA).post(`${I}/counts/${open}/cancel`, { reason: 'started by mistake' })).body.status).toBe('rejected');
  });
});

describe('reports', () => {
  it('flags stock below minimum or above maximum, scoped to the caller\'s branches', async () => {
    await as(controller).put(`${I}/items/${soap}/levels`, { warehouseId: whB, min: 10, max: 50 });
    await as(controller).put(`${I}/items/${flour}/levels`, { warehouseId: whA, min: 1, max: 5 });
    const all = (await as(ceo).get(`${I}/reports/low-stock`)).body;
    expect(all.map((r: any) => [r.code, r.sku, r.problem]).sort()).toEqual([['WH-A', 'FLOUR', 'above_max'], ['WH-B', 'SOAP', 'below_min']]);
    expect((await as(mgrA).get(`${I}/reports/low-stock`)).body.map((r: any) => r.code)).toEqual(['WH-A']);
    expect((await as(controller).put(`${I}/items/${soap}/levels`, { warehouseId: whB, min: 10, max: 5 })).body.code).toBe('invalid_levels');
  });
  it('lists expired and soon-to-expire stock', async () => {
    const e = (await as(ceo).get(`${I}/reports/expiring?days=30`)).body;
    expect(e.some((x: any) => x.batch_no === 'OLD' && x.expired)).toBe(true);
    expect(e.some((x: any) => x.batch_no === 'M3' && !x.expired)).toBe(false); // 60 days out
  });
});
