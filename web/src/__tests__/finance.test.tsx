import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import { entryBody, parseStatement } from '../pages/finance';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const base = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const btn = (scope: HTMLElement, name: string) => within(scope).queryByRole('button', { name });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

const postable = [{ id: 'a1', code: '512', name: 'Banque BNA', type: 'asset' }, { id: 'a2', code: '53', name: 'Caisse', type: 'asset' }, { id: 'a3', code: '626', name: 'Frais postaux', type: 'expense' }];
const registers = [{ id: 'r1', name: 'Caisse Alger', account_id: 'a2', balance: '5000.00' }];
const banks = [{ id: 'b1', name: 'BNA', account_id: 'a1', account_number: '••••6789', balance: '120000.00' }];
const money = { 'GET /admin/finance/accounts/postable': () => ({ body: postable }), 'GET /admin/finance/registers': () => ({ body: registers }), 'GET /admin/finance/banks': () => ({ body: banks }) };

describe('pure helpers', () => {
  it('parseStatement reads date;amount;description;reference lines and refuses anything unclear', () => {
    expect(parseStatement('2026-03-01;-1 500,50;Loyer mars;VIR1\n\n2026-03-02\t200\tVersement')).toEqual([{ date: '2026-03-01', amount: -1500.5, description: 'Loyer mars', reference: 'VIR1' }, { date: '2026-03-02', amount: 200, description: 'Versement' }]);
    expect(parseStatement('01/03/2026;100;x')).toBeNull(); expect(parseStatement('2026-03-01;abc;x')).toBeNull(); expect(parseStatement('2026-03-01;100')).toBeNull(); expect(parseStatement('2026-03-01;1.234;x')).toBeNull(); expect(parseStatement('   ')).toBeNull();
  });
  it('entryBody keeps typed amounts as numbers and leaves empty sides out, so the server judges each line', () => {
    expect(entryBody('2026-03-01', ' Frais ', [{ accountId: 'a3', debit: '120,5', credit: '', memo: ' timbres ' }, { accountId: 'a2', debit: '', credit: '120.5', memo: '' }]))
      .toEqual({ date: '2026-03-01', memo: 'Frais', lines: [{ accountId: 'a3', debit: 120.5, memo: 'timbres' }, { accountId: 'a2', credit: 120.5 }] });
  });
});

describe('journal entries, months and reports', () => {
  const entries = [
    { id: 'j1', entry_no: 'JE-1', entry_date: '2026-03-01', status: 'draft', source_type: 'manual', memo: 'Frais' },
    { id: 'j2', entry_no: 'JE-2', entry_date: '2026-03-02', status: 'posted', source_type: 'order_completed', memo: 'Vente' },
    { id: 'j3', entry_no: 'JE-3', entry_date: '2026-03-03', status: 'posted', source_type: 'manual', memo: 'Old', reversed_by_entry_id: 'j4' },
  ];
  const acc = (perms: string[], extra: Record<string, any> = {}) => base(perms, { 'GET /admin/finance/accounts': () => ({ body: [] }), 'GET /admin/finance/entries': () => ({ body: entries }), ...money, ...extra });
  it('a manual entry shows its running difference, then is sent with its lines and saved as a draft', async () => {
    const api = fakeApi(acc(['accounting.read', 'accounting.entry'], { 'POST /admin/finance/entries': () => ({ status: 201, body: { id: 'j9' } }) }));
    mount('/accounting');
    fireEvent.click(await screen.findByRole('tab', { name: dz['je.title'] }));
    const form = await screen.findByRole('form', { name: dz['je.new'] });
    await waitFor(() => expect((within(form).getByLabelText(`${dz['je.account']} 1`) as HTMLSelectElement).options.length).toBe(4));
    fill(form, dz['je.memo'], 'Timbres'); fill(form, `${dz['je.account']} 1`, 'a3'); fill(form, `${dz['tb.debit']} 1`, '120'); fill(form, `${dz['je.account']} 2`, 'a2'); fill(form, `${dz['tb.credit']} 2`, '100');
    expect(within(form).getByText(dz['je.difference'].replace('{n}', ''), { exact: false })).toBeInTheDocument();
    fill(form, `${dz['tb.credit']} 2`, '120');
    expect(within(form).getByText(dz['je.balanced'])).toBeInTheDocument();
    fireEvent.submit(form);
    await waitFor(() => expect(sent(api)[0]?.body).toMatchObject({ memo: 'Timbres', lines: [{ accountId: 'a3', debit: 120 }, { accountId: 'a2', credit: 120 }] }));
    expect(await within(form).findByText(dz['je.created'])).toBeInTheDocument();
  });
  it('post and delete only drafts, reverse only posted entries not already reversed; deleting uses DELETE', async () => {
    const api = fakeApi(acc(['accounting.read', 'accounting.entry', 'accounting.post'], { 'DELETE /admin/finance/entries/j1': () => ({ body: { deleted: true } }) }));
    const { container } = mount('/accounting');
    fireEvent.click(await screen.findByRole('tab', { name: dz['je.title'] }));
    const j1 = await found(container, '[data-row="j1"]'); const j2 = container.querySelector('[data-row="j2"]') as HTMLElement; const j3 = container.querySelector('[data-row="j3"]') as HTMLElement;
    expect(btn(j1, dz['je.post'])).toBeInTheDocument(); expect(btn(j1, dz['je.reverse'])).toBeNull();
    expect(btn(j2, dz['je.post'])).toBeNull(); expect(btn(j2, dz['je.reverse'])).toBeInTheDocument(); expect(btn(j2, dz['je.delete'])).toBeNull();
    expect(btn(j3, dz['je.reverse'])).toBeNull(); expect(j3).toHaveTextContent(dz['je.reversed']);
    fireEvent.click(btn(j1, dz['je.delete'])!); fireEvent.submit(screen.getByRole('form', { name: dz['je.delete'] }));
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ method: 'DELETE', path: '/admin/finance/entries/j1' }));
  });
  it('without the entry permission there is no entry form; without posting there is no post button', async () => {
    fakeApi(acc(['accounting.read']));
    const { container } = mount('/accounting');
    fireEvent.click(await screen.findByRole('tab', { name: dz['je.title'] }));
    const j1 = await found(container, '[data-row="j1"]');
    expect(screen.queryByRole('form', { name: dz['je.new'] })).toBeNull(); expect(btn(j1, dz['je.post'])).toBeNull(); expect(btn(j1, dz['je.delete'])).toBeNull();
  });
  it('closing a month uses its first day in the address and is offered only for open months', async () => {
    const api = fakeApi(acc(['accounting.read', 'accounting.close'], { 'GET /admin/finance/periods': () => ({ body: [{ id: 'p2', start_date: '2026-02-01', end_date: '2026-02-28', status: 'open' }, { id: 'p1', start_date: '2026-01-01', end_date: '2026-01-31', status: 'closed' }] }), 'POST /admin/finance/periods/2026-02-01/close': () => ({ body: {} }) }));
    const { container } = mount('/accounting');
    fireEvent.click(await screen.findByRole('tab', { name: dz['per.title'] }));
    const p2 = await found(container, '[data-row="p2"]');
    expect(btn(container.querySelector('[data-row="p1"]') as HTMLElement, dz['per.close'])).toBeNull();
    fireEvent.click(btn(p2, dz['per.close'])!); fireEvent.submit(screen.getByRole('form', { name: dz['per.close'] }));
    await waitFor(() => expect(sent(api)[0]?.path).toBe('/admin/finance/periods/2026-02-01/close'));
  });
  it('reports: the balance sheet warns when it does not balance; a ledger asks for its account', async () => {
    const api = fakeApi(acc(['accounting.read'], {
      'GET /admin/finance/reports/balance-sheet': () => ({ body: { asOf: '2026-03-31', assets: [{ code: '53', name: 'Caisse', amount: '100.00' }], liabilities: [], equity: [], currentResult: '90.00', totalAssets: '100.00', totalLiabilitiesAndEquity: '90.00', balanced: false } }),
      'GET /admin/finance/reports/ledger/a2': () => ({ body: { account: {}, opening: '0.00', closing: '100.00', lines: [{ entry_date: '2026-03-01', entry_no: 'JE-7', memo: 'Vente', debit: '100.00', credit: '0', balance: '100.00' }] } }),
    }));
    mount('/accounting');
    fireEvent.click(await screen.findByRole('tab', { name: dz['rep.title'] }));
    const form = await screen.findByRole('form', { name: dz['rep.title'] });
    fill(form, dz['rep.kind'], 'bs'); fireEvent.submit(form);
    expect(await screen.findByText(dz['rep.bs_unbalanced'])).toBeInTheDocument();
    expect(api.calls.some(c => c.path.startsWith('/admin/finance/reports/balance-sheet?asOf='))).toBe(true);
    fill(form, dz['rep.kind'], 'ledger');
    await waitFor(() => expect((within(form).getByLabelText(dz['je.account']) as HTMLSelectElement).options.length).toBe(4));
    fill(form, dz['je.account'], 'a2'); fireEvent.submit(form);
    expect(await screen.findByText('JE-7')).toBeInTheDocument();
  });
});

describe('treasury', () => {
  const sessions = [{ id: 's1', register: 'Caisse Alger', status: 'open', opening_float: '5000.00' }, { id: 's2', register: 'Caisse Alger', status: 'pending_review', opening_float: '1000', expected_amount: '1500', counted_amount: '1400', difference: '-100.00' }];
  const t = (perms: string[], extra: Record<string, any> = {}) => base(perms, { ...money, 'GET /admin/finance/sessions': () => ({ body: sessions }), ...extra });
  it('a cashier counts and closes; only a reviewer sees the review; the count is sent as a number', async () => {
    const api = fakeApi(t(['treasury.read', 'treasury.cash', 'treasury.handover'], { 'POST /admin/finance/sessions/s1/close': () => ({ body: {} }) }));
    const { container } = mount('/treasury');
    const s1 = await found(container, '[data-row="s1"]'); const s2 = container.querySelector('[data-row="s2"]') as HTMLElement;
    expect(btn(s2, dz['ses.review'])).toBeNull(); expect(btn(s2, dz['ses.close'])).toBeNull();
    expect(screen.queryByRole('tab', { name: dz['rf.title'] })).toBeNull();
    fireEvent.click(btn(s1, dz['ses.close'])!);
    const f = screen.getByRole('form', { name: dz['ses.close'] }); fill(f, dz['ses.counted'], '4980.50'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ counted: 4980.5 }));
  });
  it('a reviewer explains a difference', async () => {
    const api = fakeApi(t(['treasury.read', 'treasury.review'], { 'POST /admin/finance/sessions/s2/review': () => ({ body: {} }) }));
    const { container } = mount('/treasury');
    const s2 = await found(container, '[data-row="s2"]');
    expect(btn(container.querySelector('[data-row="s1"]') as HTMLElement, dz['ses.close'])).toBeNull();
    expect(btn(container.querySelector('[data-row="s1"]') as HTMLElement, dz['ses.review'])).toBeNull(); // an open session has nothing to review yet
    fireEvent.click(btn(s2, dz['ses.review'])!);
    const f = screen.getByRole('form', { name: dz['ses.review'] }); fill(f, dz['ses.review_note'], 'Erreur de rendu monnaie'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ note: 'Erreur de rendu monnaie' }));
  });
  it('receiving cash from a driver names the driver from the row and the till from the list', async () => {
    const api = fakeApi(t(['treasury.read', 'treasury.handover'], { 'GET /admin/finance/driver-cash': () => ({ body: [{ driver_id: 'd1', full_name: 'Karim L.', deliveries: 3, amount: '4500.00', oldest: '2026-03-01T10:00:00Z' }] }), 'POST /admin/finance/handovers': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/treasury');
    fireEvent.click(await screen.findByRole('tab', { name: dz['dc.title'] }));
    fireEvent.click(btn(await found(container, '[data-row="d1"]'), dz['dc.receive'])!);
    const f = screen.getByRole('form', { name: dz['dc.receive'] }); fill(f, dz['dc.register'], 'r1'); fill(f, dz['dc.received_amount'], '4500'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ driverId: 'd1', registerId: 'r1', receivedAmount: 4500 }));
  });
  it('a refund can only be paid from a real till or bank account', async () => {
    const api = fakeApi(t(['refunds.pay', 'treasury.read'], { 'GET /admin/finance/refunds/pending': () => ({ body: [{ id: 'rf1', amount: '800.00', reason: 'Colis abîmé', order_no: 'ORD-1', ticket_no: 'TK-1' }] }), 'POST /admin/finance/refunds/rf1/pay': () => ({ body: {} }) }));
    const { container } = mount('/treasury');
    fireEvent.click(await screen.findByRole('tab', { name: dz['rf.title'] }));
    fireEvent.click(btn(await found(container, '[data-row="rf1"]'), dz['rf.pay'])!);
    const f = screen.getByRole('form', { name: dz['rf.pay'] });
    await waitFor(() => expect([...(within(f).getByLabelText(dz['pm.source']) as HTMLSelectElement).options].map(o => o.value)).toEqual(['', 'a2', 'a1'])); // never the expense account
    fill(f, dz['rf.borne_by'], 'merchant'); fill(f, dz['prl.method'], 'cash'); fill(f, dz['pm.source'], 'a2'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ borneBy: 'merchant', method: 'cash', sourceAccountId: 'a2' }));
  });
  it('bank: masked number, an unreadable statement is refused before sending, a match sends the chosen book line', async () => {
    const api = fakeApi(t(['treasury.read', 'treasury.bank'], {
      'GET /admin/finance/banks/b1/reconciliation': () => ({ body: { ledgerBalance: '1000.00', statementTotal: '900.00', explained: true, unmatchedStatement: [{ id: 'tx1', tx_date: '2026-03-02', amount: '-100.00', description: 'Frais' }], unmatchedLedger: [{ id: 'l1', entry_date: '2026-03-02', amount: '-100.00', entry_no: 'JE-5', memo: 'Frais' }] } }),
      'POST /admin/finance/bank-transactions/tx1/match': () => ({ body: {} }), 'POST /admin/finance/banks/b1/transactions': () => ({ status: 201, body: { added: 1, skipped: 0 } }),
    }));
    const { container } = mount('/treasury');
    fireEvent.click(await screen.findByRole('tab', { name: dz['bank.title'] }));
    const row = await found(container, '[data-row="b1"]'); expect(row).toHaveTextContent('••••6789');
    fireEvent.click(btn(row, dz['common.details'])!);
    const tx = await found(container, '[data-tx="tx1"]');
    expect((btn(tx, dz['bank.match']) as HTMLButtonElement).disabled).toBe(true);
    fill(tx, dz['bank.match_with'], 'l1'); fireEvent.click(btn(tx, dz['bank.match'])!);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/admin/finance/bank-transactions/tx1/match', body: { lineId: 'l1' } }));
    const imp = screen.getByRole('form', { name: dz['bank.import'] });
    fill(imp, dz['bank.import'], '02/03/2026;100;x'); fireEvent.submit(imp);
    expect(await within(container).findByText(dz['error.statement_unreadable'])).toBeInTheDocument(); expect(sent(api)).toHaveLength(1);
    fill(imp, dz['bank.import'], '2026-03-05;250;Versement'); fireEvent.submit(imp);
    await waitFor(() => expect(sent(api)[1]?.body).toEqual({ rows: [{ date: '2026-03-05', amount: 250, description: 'Versement' }] }));
  });
});

describe('settlements', () => {
  const s = (perms: string[], extra: Record<string, any> = {}) => base(perms, { ...money,
    'GET /admin/finance/settlements/merchants/balances': () => ({ body: [{ merchant_id: 'm1', name: 'Pizzeria Atlas', owed: '1080.00' }] }),
    'GET /admin/finance/settlements/drivers/parties': () => ({ body: [{ id: 'd1', name: 'Karim L.', status: 'approved' }] }),
    'GET /admin/finance/settlements/merchants': () => ({ body: [{ id: 'ms1', merchant_name: 'Pizzeria Atlas', status: 'draft', net: '1080' }, { id: 'ms2', merchant_name: 'Pizzeria Atlas', status: 'approved', net: '500' }] }), ...extra });
  it('preparing a merchant settlement sends the merchant from the row and the chosen date', async () => {
    const api = fakeApi(s(['settlements.read', 'settlements.prepare'], { 'POST /admin/finance/settlements/merchants': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/settlements');
    fireEvent.click(btn(await found(container, '[data-row="m1"]'), dz['stl.prepare'])!);
    const f = screen.getByRole('form', { name: dz['stl.prepare'] }); fill(f, dz['stl.up_to'], '2026-03-31'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ partyId: 'm1', upTo: '2026-03-31' }));
  });
  it('payment is offered only on approved settlements, to finance, from a till or bank', async () => {
    fakeApi(s(['settlements.read', 'settlements.prepare']));
    let m = mount('/settlements');
    fireEvent.click(await screen.findByRole('tab', { name: dz['stl.merchants'] }));
    expect(btn(await found(m.container, '[data-row="ms1"]'), dz['stl.submit'])).toBeInTheDocument();
    expect(btn(m.container.querySelector('[data-row="ms2"]') as HTMLElement, dz['stl.pay'])).toBeNull();
    m.unmount();
    fakeApi(s(['settlements.read', 'settlements.pay', 'treasury.read']));
    m = mount('/settlements');
    fireEvent.click(await screen.findByRole('tab', { name: dz['stl.merchants'] }));
    expect(btn(await found(m.container, '[data-row="ms1"]'), dz['stl.pay'])).toBeNull(); expect(btn(m.container.querySelector('[data-row="ms1"]') as HTMLElement, dz['stl.submit'])).toBeNull();
    fireEvent.click(btn(m.container.querySelector('[data-row="ms2"]') as HTMLElement, dz['stl.pay'])!);
    const f = screen.getByRole('form', { name: dz['stl.pay'] });
    await waitFor(() => expect([...(within(f).getByLabelText(dz['pm.source']) as HTMLSelectElement).options].map(o => o.value)).toEqual(['', 'a2', 'a1']));
  });
  it('a driver deduction needs its contractual basis; a bonus does not', async () => {
    const api = fakeApi(s(['settlements.read', 'settlements.prepare'], { 'GET /admin/finance/settlements/drivers': () => ({ body: [] }), 'POST /admin/finance/settlements/driver-adjustments': () => ({ status: 201, body: {} }) }));
    mount('/settlements');
    fireEvent.click(await screen.findByRole('tab', { name: dz['stl.drivers'] }));
    const f = await screen.findByRole('form', { name: dz['stl.dadjust'] });
    expect((within(f).getByLabelText(dz['stl.basis']) as HTMLInputElement).required).toBe(false);
    await waitFor(() => expect((within(f).getByLabelText(dz['dsp.driver']) as HTMLSelectElement).options.length).toBe(2));
    fill(f, dz['dsp.driver'], 'd1'); fill(f, dz['prl.kind'], 'deduction');
    expect((within(f).getByLabelText(dz['stl.basis']) as HTMLInputElement).required).toBe(true);
    fill(f, dz['prl.amount'], '300'); fill(f, dz['f.reason'], 'Colis perdu'); fill(f, dz['stl.basis'], 'Contrat art. 7');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ driverId: 'd1', kind: 'deduction', amount: 300, reason: 'Colis perdu', authorizationRef: 'Contrat art. 7' }));
  });
});

describe('menu', () => {
  it('a cashier sees treasury but not settlements', async () => {
    fakeApi(base(['treasury.read', 'treasury.cash'], { ...money, 'GET /admin/finance/sessions': () => ({ body: [] }) }));
    mount('/treasury');
    const nav = await screen.findByRole('navigation');
    await waitFor(() => expect(within(nav).getByText(dz['nav.treasury'])).toBeInTheDocument());
    expect(within(nav).queryByText(dz['nav.settlements'])).toBeNull(); expect(within(nav).queryByText(dz['nav.accounting'])).toBeNull();
  });
});
