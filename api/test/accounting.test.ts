import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { toCsv } from '../src/common/csv';

// ---------------------------------------------------------------------------------------------
// The chart below is a TEST FIXTURE with invented codes. It is not the Algerian national chart.
// The system ships with no accounts: the accountant creates the real chart.
// ---------------------------------------------------------------------------------------------
describe('csv writer (pure)', () => {
  it('quotes cells and neutralizes spreadsheet formulas', () => {
    expect(toCsv([['a', 'b,c', 'say "hi"'], ['=1+1', '-5', '@x', '+7']])).toBe('a,"b,c","say ""hi"""\r\n\'=1+1,-5,\'@x,+7\r\n');
  });
});

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
  del: (u: string) => http().delete(u).set('Authorization', `Bearer ${tok}`),
});
const login = async (e: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: e, password: pw })).body.accessToken as string;
const F = '/v1/admin/finance';
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
const A: Record<string, string> = {};  // account code -> id
let ceo: string, fm: string, acc1: string, acc2: string, cashier: string, outsider: string, sup: string, agent: string;
const today = () => new Date().toISOString().slice(0, 10);
let seq = 0;

async function account(code: string, name: string, type: string, extra: object = {}) {
  const r = await as(fm).post(`${F}/accounts`, { code, name, type, ...extra }); expect(r.status).toBe(201); A[code] = r.body.id; return r.body.id as string;
}
const entry = (tok: string, lines: [string, number, number][], date = today(), memo = 'Test entry') =>
  as(tok).post(`${F}/entries`, { date, memo, lines: lines.map(([c, d, cr]) => ({ accountId: A[c], debit: d || undefined, credit: cr || undefined })) });
const postManual = async (lines: [string, number, number][], date = today()) => { const e = await entry(acc1, lines, date); expect(e.status).toBe(201); const p = await as(acc2).post(`${F}/entries/${e.body.id}/post`); expect(p.status).toBe(200); return { id: e.body.id as string, entryNo: p.body.entryNo as string }; };
const bal = async (code: string) => Number((await t.db.query(`select coalesce(sum(l.debit-l.credit),0) as b from journal_lines l join journal_entries e on e.id=l.entry_id where e.status='posted' and l.account_id=$1`, [A[code]])).rows[0].b);

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  await seedUser(t.db, t.boot, 'fm@test.dz', 'finance_manager'); fm = await login('fm@test.dz');
  await seedUser(t.db, t.boot, 'acc1@test.dz', 'accountant'); acc1 = await login('acc1@test.dz');
  await seedUser(t.db, t.boot, 'acc2@test.dz', 'accountant'); acc2 = await login('acc2@test.dz');
  await seedUser(t.db, t.boot, 'cash@test.dz', 'cashier'); cashier = await login('cash@test.dz');
  await seedUser(t.db, t.boot, 'out@test.dz', 'hr'); outsider = await login('out@test.dz');
  await seedUser(t.db, t.boot, 'sup@test.dz', 'support_supervisor'); sup = await login('sup@test.dz');
  await seedUser(t.db, t.boot, 'agent@test.dz', 'support_agent'); agent = await login('agent@test.dz');
});
afterAll(async () => { await t.app.close(); });

describe('chart of accounts and mappings', () => {
  it('is created by finance managers only; codes are unique; group accounts take no entries', async () => {
    expect((await as(acc1).post(`${F}/accounts`, { code: 'T10', name: 'Till', type: 'asset' })).status).toBe(403);
    await account('T00', 'Test group', 'asset', { allowPosting: false });
    await account('T10', 'Test till', 'asset'); await account('T11', 'Test bank', 'asset'); await account('T12', 'Cash with drivers', 'asset'); await account('T13', 'Advances to staff', 'asset');
    await account('T20', 'Merchant payable', 'liability'); await account('T21', 'Tax payable', 'liability'); await account('T22', 'Payroll withholdings', 'liability'); await account('T23', 'Employer charges due', 'liability');
    await account('T30', 'Test equity', 'equity'); await account('T40', 'Commission revenue', 'revenue'); await account('T41', 'Delivery revenue', 'revenue');
    await account('T50', 'Salary expense', 'expense'); await account('T51', 'Employer charges expense', 'expense'); await account('T52', 'Refund expense', 'expense'); await account('T53', 'Cash over/short', 'expense'); await account('T60', '=SUM(A1) tricky name', 'expense');
    expect((await as(fm).post(`${F}/accounts`, { code: 'T10', name: 'dup', type: 'asset' })).body.code).toBe('duplicate_account_code');
    expect((await as(acc1).get(`${F}/accounts`)).body.length).toBe(17);
    expect((await as(outsider).get(`${F}/accounts`)).status).toBe(403);
  });
  it('mappings point business meanings to postable accounts; unmapped keys are listed as not configured', async () => {
    expect((await as(fm).put(`${F}/mappings/nonsense`, { accountId: A.T10 })).body.code).toBe('unknown_mapping_key');
    expect((await as(fm).put(`${F}/mappings/merchant_payable`, { accountId: A.T00 })).body.code).toBe('account_not_postable');
    expect((await as(acc1).put(`${F}/mappings/merchant_payable`, { accountId: A.T20 })).status).toBe(403);
    expect((await as(fm).put(`${F}/mappings/merchant_payable`, { accountId: A.T20 })).status).toBe(200);
    const m = (await as(acc1).get(`${F}/mappings`)).body;
    expect(m.find((x: any) => x.key === 'merchant_payable').account.code).toBe('T20'); expect(m.find((x: any) => x.key === 'commission_revenue').account).toBeNull();
    expect((await t.db.query(`select 1 from audit_events where action='mapping.set'`)).rowCount).toBe(1);
  });
});

describe('journal entries', () => {
  it('rejects unbalanced, single-line and two-sided lines', async () => {
    expect((await entry(acc1, [['T10', 100, 0], ['T30', 0, 90]])).body.code).toBe('entry_not_balanced');
    expect((await entry(acc1, [['T10', 100, 0]])).body.code).toBe('entry_needs_two_lines');
    expect((await as(acc1).post(`${F}/entries`, { date: today(), memo: 'both sides', lines: [{ accountId: A.T10, debit: 5, credit: 5 }, { accountId: A.T30, credit: 0, debit: 0 }] })).body.code).toBe('invalid_line');
    expect((await as(outsider).post(`${F}/entries`, { date: today(), memo: 'x y z', lines: [] })).status).toBe(403);
  });
  it('a manual entry is created by one person and posted by another; posting needs an account that accepts entries', async () => {
    const e = await entry(acc1, [['T10', 1000, 0], ['T30', 0, 1000]], today(), 'Opening capital');
    expect((await as(acc1).post(`${F}/entries/${e.body.id}/post`)).body.code).toBe('separation_of_duties');
    expect((await as(cashier).post(`${F}/entries/${e.body.id}/post`)).status).toBe(403);
    const p = await as(acc2).post(`${F}/entries/${e.body.id}/post`); expect(p.body.entryNo).toMatch(/^JE-\d{8}$/);
    expect((await as(acc2).post(`${F}/entries/${e.body.id}/post`)).body.code).toBe('entry_not_draft');
    expect(await bal('T10')).toBe(1000);
    const d = await entry(acc1, [['T10', 5, 0], ['T30', 0, 5]]); expect((await as(acc1).del(`${F}/entries/${d.body.id}`)).body.deleted).toBe(true); // a draft may be discarded by its author
  });
  it('the database refuses unbalanced posting and any change to a posted entry', async () => {
    const e = await postManual([['T10', 200, 0], ['T30', 0, 200]]);
    await expect(t.db.query(`update journal_entries set memo='edited' where id=$1`, [e.id])).rejects.toThrow(/cannot be changed/);
    await expect(t.db.query(`delete from journal_entries where id=$1`, [e.id])).rejects.toThrow(/never deleted|cannot be changed/);
    await expect(t.db.query(`update journal_lines set debit = 1 where entry_id=$1 and line_no=1`, [e.id])).rejects.toThrow(/posted journal entry/);
    await expect(t.db.query(`delete from journal_lines where entry_id=$1`, [e.id])).rejects.toThrow(/posted journal entry/);
    await expect(t.db.query(`insert into journal_lines(entry_id,line_no,account_id,debit) values ($1,9,$2,5)`, [e.id, A.T10])).rejects.toThrow(/posted journal entry/);
    const draft = (await t.db.query(`insert into journal_entries(company_id,entry_date,period_id,source_type,memo) select company_id, current_date, period_id, 'manual', 'sql draft' from journal_entries where id=$1 returning id`, [e.id])).rows[0].id;
    await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,debit) values ($1,1,$2,100)`, [draft, A.T10]);
    await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,credit) values ($1,2,$2,60)`, [draft, A.T30]);
    await expect(t.db.query(`update journal_entries set status='posted' where id=$1`, [draft])).rejects.toThrow(/not balanced/);
    await t.db.query(`update journal_lines set credit=100 where entry_id=$1 and line_no=2`, [draft]);
    await t.db.query(`update journal_entries set status='posted', entry_no='JE-SQL-1' where id=$1`, [draft]); // balanced now: accepted
    const grp = (await t.db.query(`insert into journal_entries(company_id,entry_date,period_id,source_type,memo) select company_id, current_date, period_id, 'manual', 'to a group' from journal_entries where id=$1 returning id`, [e.id])).rows[0].id;
    await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,debit) values ($1,1,$2,10), ($1,2,$3,0.0001)`, [grp, A.T00, A.T30]).catch(() => 0);
    await t.db.query(`delete from journal_lines where entry_id=$1`, [grp]); await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,debit) values ($1,1,$2,10)`, [grp, A.T00]); await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,credit) values ($1,2,$2,10)`, [grp, A.T30]);
    await expect(t.db.query(`update journal_entries set status='posted' where id=$1`, [grp])).rejects.toThrow(/cannot be posted to/);
    await t.db.query(`delete from journal_lines where entry_id=$1`, [grp]); await t.db.query(`delete from journal_entries where id=$1`, [grp]);
  });
  it('is corrected by a reversal, never by editing: one reversal per entry, with a reason', async () => {
    const e = await postManual([['T10', 300, 0], ['T30', 0, 300]]); const before = await bal('T10');
    expect((await as(acc2).post(`${F}/entries/${e.id}/reverse`, { date: today(), reason: 'no' })).status).toBe(400);
    expect((await as(cashier).post(`${F}/entries/${e.id}/reverse`, { date: today(), reason: 'wrong cash' })).status).toBe(403);
    const r = await as(acc2).post(`${F}/entries/${e.id}/reverse`, { date: today(), reason: 'Posted to the wrong account' });
    expect(r.status).toBe(200); expect(await bal('T10')).toBe(before - 300);
    const orig = (await as(acc1).get(`${F}/entries/${e.id}`)).body; expect(orig.reversed_by_entry_id).toBe(r.body.reversalId);
    const rev = (await as(acc1).get(`${F}/entries/${r.body.reversalId}`)).body; expect(rev.lines.map((l: any) => [l.code, l.debit, l.credit])).toEqual([['T10', '0.00', '300.00'], ['T30', '300.00', '0.00']]);
    expect((await as(acc2).post(`${F}/entries/${e.id}/reverse`, { date: today(), reason: 'Second attempt here' })).body.code).toBe('entry_not_reversible');
    expect((await as(acc2).post(`${F}/entries/${r.body.reversalId}/reverse`, { date: today(), reason: 'Reverse the reversal' })).body.code).toBe('entry_not_reversible');
    expect((await t.db.query(`select 1 from audit_events where action='journal.reversed' and entity_id=$1`, [e.id])).rowCount).toBe(1);
  });
});

describe('accounting periods', () => {
  it('months close in order, not while drafts remain, and a closed month accepts nothing — not even by direct SQL', async () => {
    const d1 = '2025-01-15', d2 = '2025-02-10';
    await postManual([['T10', 50, 0], ['T30', 0, 50]], d1); await postManual([['T10', 70, 0], ['T30', 0, 70]], d2);
    expect((await as(fm).post(`${F}/periods/2025-02-01/close`)).body.code).toBe('earlier_period_open');
    expect((await as(acc2).post(`${F}/periods/2025-01-01/close`)).status).toBe(403);
    const draft = await entry(acc1, [['T10', 5, 0], ['T30', 0, 5]], d1);
    expect((await as(fm).post(`${F}/periods/2025-01-01/close`)).body.code).toBe('draft_entries_exist');
    await as(acc1).del(`${F}/entries/${draft.body.id}`);
    expect((await as(fm).post(`${F}/periods/2025-01-01/close`)).body.status).toBe('closed');
    expect((await entry(acc1, [['T10', 5, 0], ['T30', 0, 5]], d1)).body.code).toBe('period_closed');
    const periodId = (await t.db.query(`select id from accounting_periods where start_date='2025-01-01'`)).rows[0].id;
    const sneaky = (await t.db.query(`insert into journal_entries(company_id,entry_date,period_id,source_type,memo) values ($1,'2025-01-20',$2,'manual','sneaky') returning id`, [t.boot.companyId, periodId])).rows[0].id;
    await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,debit) values ($1,1,$2,5)`, [sneaky, A.T10]); await t.db.query(`insert into journal_lines(entry_id,line_no,account_id,credit) values ($1,2,$2,5)`, [sneaky, A.T30]);
    await expect(t.db.query(`update journal_entries set status='posted' where id=$1`, [sneaky])).rejects.toThrow(/period is not open/);
    await t.db.query(`delete from journal_lines where entry_id=$1`, [sneaky]); await t.db.query(`delete from journal_entries where id=$1`, [sneaky]);
    expect((await as(fm).post(`${F}/periods/2025-01-01/close`)).body.code).toBe('period_closed');
    // a mistake in a closed month is fixed by reversing in the current month
    const jan = (await t.db.query(`select id from journal_entries where entry_date='2025-01-15'`)).rows[0].id;
    expect((await as(acc2).post(`${F}/entries/${jan}/reverse`, { date: today(), reason: 'January entry was wrong' })).status).toBe(200);
  });
});

describe('reports', () => {
  it('trial balance balances; ledger has running balances; balance sheet balances with the current result', async () => {
    await postManual([['T50', 400, 0], ['T10', 0, 400]]); await postManual([['T10', 900, 0], ['T40', 0, 900]]);
    const y = `${new Date().getUTCFullYear()}`; const tb = (await as(acc1).get(`${F}/reports/trial-balance?from=${y}-01-01&to=${y}-12-31`)).body;
    expect(tb.totals.debit).toBe(tb.totals.credit); expect(Number(tb.totals.closingNet)).toBe(0);
    const led = (await as(acc1).get(`${F}/reports/ledger/${A.T10}?from=${y}-01-01&to=${y}-12-31`)).body;
    expect(led.lines.at(-1).balance).toBe(led.closing); expect(Number(led.closing)).toBe(await bal('T10'));
    const pl = (await as(acc1).get(`${F}/reports/profit-loss?from=${y}-01-01&to=${y}-12-31`)).body; expect(pl.totalRevenue).toBe('900.00'); expect(pl.totalExpenses).toBe('400.00'); expect(pl.result).toBe('500.00');
    const bs = (await as(acc1).get(`${F}/reports/balance-sheet?asOf=${today()}`)).body; expect(bs.balanced).toBe(true); expect(bs.currentResult).toBe('500.00');
    expect(Number(bs.totalAssets)).toBe(Number(bs.totalLiabilitiesAndEquity));
    const csv = await as(acc1).get(`${F}/reports/trial-balance.csv?from=${y}-01-01&to=${y}-12-31`); expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\r\n')[0]).toBe('code,name,type,opening,debit,credit,closing');
    await postManual([['T60', 10, 0], ['T10', 0, 10]]);
    expect((await as(acc1).get(`${F}/reports/trial-balance.csv?from=${y}-01-01&to=${y}-12-31`)).text).toContain(`'=SUM(A1) tricky name`);
    expect((await as(outsider).get(`${F}/reports/trial-balance`)).status).toBe(403);
  });
});
