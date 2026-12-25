import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const base = (perms: string[], extra: Record<string, any> = {}, me: object = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms, me) }), ...extra });
const row = (c: HTMLElement, attr: string, v: string) => c.querySelector(`[${attr}="${v}"]`) as HTMLElement;
/** Waits until the element exists (waitFor only retries when the callback throws). */
const found = (c: HTMLElement, attr: string, v: string) => waitFor(() => { const el = row(c, attr, v); if (!el) throw new Error(`no [${attr}=${v}] yet`); return el; });
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

describe('accounting set-up', () => {
  const accounts = [
    { id: 'a1', code: '512', name: 'Banque', type: 'asset', parent_id: null, allow_posting: true, active: true },
    { id: 'a2', code: '40', name: 'Fournisseurs (titre)', type: 'liability', parent_id: null, allow_posting: false, active: true },
    { id: 'a3', code: '401', name: 'Fournisseurs', type: 'liability', parent_id: 'a2', allow_posting: true, active: false },
  ];
  it('lists the chart and adds an account with exactly what was typed; read-only users see no form', async () => {
    const api = fakeApi(base(['accounting.read', 'accounting.manage'], { 'GET /admin/finance/accounts': () => ({ body: accounts }), 'POST /admin/finance/accounts': () => ({ status: 201, body: { id: 'a4' } }) }));
    const { container } = mount('/accounting');
    await screen.findByText('Banque');
    expect(row(container, 'data-code', '40')).toHaveTextContent(dz['acc.posting.no']); expect(row(container, 'data-code', '401')).toHaveTextContent(dz['acc.inactive']);
    fireEvent.change(screen.getByLabelText(dz['acc.code']), { target: { value: ' 4011 ' } });
    fireEvent.change(screen.getByLabelText(dz['acc.name']), { target: { value: 'Fournisseurs locaux' } });
    fireEvent.change(screen.getByLabelText(dz['acc.type']), { target: { value: 'liability' } });
    fireEvent.change(screen.getByLabelText(dz['acc.parent']), { target: { value: 'a2' } });
    fireEvent.click(screen.getByRole('button', { name: dz['acc.create'] }));
    await screen.findByText(dz['acc.created'].replace('{code}', '4011'));
    expect(api.calls.find(c => c.method === 'POST' && c.path === '/admin/finance/accounts')!.body).toEqual({ code: '4011', name: 'Fournisseurs locaux', type: 'liability', parentId: 'a2', allowPosting: true });
  });
  it('without the manage permission there is no form and no activate button', async () => {
    fakeApi(base(['accounting.read'], { 'GET /admin/finance/accounts': () => ({ body: accounts }) }));
    mount('/accounting'); await screen.findByText('Banque');
    expect(screen.queryByRole('button', { name: dz['acc.create'] })).toBeNull(); expect(screen.queryByRole('button', { name: dz['acc.deactivate'] })).toBeNull();
  });
  it('mappings: shows which meanings have no account, offers only active postable accounts, and saves the choice', async () => {
    let maps = [{ key: 'inventory_asset', account: null }, { key: 'supplier_payable', account: null }, { key: 'brand_new_key', account: { code: '512', name: 'Banque' } }];
    const api = fakeApi(base(['accounting.read', 'accounting.manage'], {
      'GET /admin/finance/accounts': () => ({ body: accounts }), 'GET /admin/finance/mappings': () => ({ body: maps }),
      'PUT /admin/finance/mappings/supplier_payable': () => { maps = maps.map(m => m.key === 'supplier_payable' ? { ...m, account: { code: '512', name: 'Banque' } } : m); return { body: {} }; },
    }));
    const { container } = mount('/accounting');
    fireEvent.click(await screen.findByRole('tab', { name: dz['acc.tab.mappings'] }));
    expect(await screen.findByText(dz['acc.map.missing'].replace('{n}', '2'))).toBeInTheDocument();
    const r = row(container, 'data-key', 'supplier_payable'); expect(r).toHaveTextContent(dz['map.supplier_payable']); expect(r).toHaveTextContent(dz['acc.map.not_set']);
    expect(row(container, 'data-key', 'brand_new_key')).toHaveTextContent('brand_new_key');
    const select = within(r).getByLabelText(dz['acc.map.change']) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(2));
    expect([...select.options].map(o => o.value)).toEqual(['', 'a1']);          // "40" is a heading, "401" is inactive: not offered
    expect(within(r).getByRole('button', { name: dz['common.save'] })).toBeDisabled();
    fireEvent.change(select, { target: { value: 'a1' } }); fireEvent.click(within(r).getByRole('button', { name: dz['common.save'] }));
    expect(await screen.findByText(dz['acc.map.missing'].replace('{n}', '1'))).toBeInTheDocument();
    expect(api.calls.find(c => c.method === 'PUT')!.body).toEqual({ accountId: 'a1' });
  });
  it('events: explains each blocked reason in words, and posting needs its own permission', async () => {
    const events = [
      { id: 'e1', type: 'goods_receipt', ref_id: 'g', status: 'blocked', blocked_reason: 'accounting_not_configured:inventory_asset', created_at: '2026-01-02T10:00:00Z', processed_at: null },
      { id: 'e2', type: 'order_completed', ref_id: 'o', status: 'blocked', blocked_reason: 'commission_not_set', created_at: '2026-01-02T10:00:00Z', processed_at: null },
      { id: 'e3', type: 'order_completed', ref_id: 'o2', status: 'posted', blocked_reason: null, created_at: '2026-01-02T10:00:00Z', processed_at: null },
    ];
    const api = fakeApi(base(['accounting.read', 'accounting.post'], { 'GET /admin/finance/accounts': () => ({ body: [] }), 'GET /admin/finance/outbox': () => ({ body: events }), 'POST /admin/finance/outbox/process': () => ({ body: { posted: 0, blocked: 2 } }) }));
    const { container } = mount('/accounting');
    fireEvent.click(await screen.findByRole('tab', { name: dz['acc.tab.outbox'] }));
    await screen.findByText(dz['ob.reason.accounting_not_configured'].replace('{what}', dz['map.inventory_asset']));
    expect(row(container, 'data-id', 'e2')).toHaveTextContent(dz['ob.reason.commission_not_set']);
    expect(row(container, 'data-id', 'e3')).toBeNull();                                         // posted events are not listed as waiting
    fireEvent.click(screen.getByRole('button', { name: dz['ob.process'] }));
    expect(await screen.findByText(dz['ob.result'].replace('{posted}', '0').replace('{blocked}', '2'))).toBeInTheDocument();
    expect(api.calls.some(c => c.method === 'POST' && c.path === '/admin/finance/outbox/process')).toBe(true);
  });
  it('the post button is not offered without the posting permission', async () => {
    fakeApi(base(['accounting.read'], { 'GET /admin/finance/accounts': () => ({ body: [] }), 'GET /admin/finance/outbox': () => ({ body: [] }) }));
    mount('/accounting'); fireEvent.click(await screen.findByRole('tab', { name: dz['acc.tab.outbox'] }));
    await screen.findByText(dz['ob.empty']); expect(screen.queryByRole('button', { name: dz['ob.process'] })).toBeNull();
  });
  it('trial balance: says whether debits equal credits', async () => {
    fakeApi(base(['accounting.read'], { 'GET /admin/finance/accounts': () => ({ body: [] }), 'GET /admin/finance/reports/trial-balance': () => ({ body: { from: 'x', to: 'y', rows: [{ code: '512', name: 'Banque', opening: '0', debit: '100.00', credit: '0', closing: '100.00' }], totals: { debit: '100.00', credit: '90.00', openingNet: '0.00', closingNet: '10.00' } } }) }));
    mount('/accounting'); fireEvent.click(await screen.findByRole('tab', { name: dz['acc.tab.tb'] }));
    expect(await screen.findByText(dz['tb.unbalanced'])).toBeInTheDocument();
  });
});

describe('legal obligations', () => {
  const ob = (o: object) => ({ id: 'o1', ref_no: 'OB-000001', title: 'حماية المعطيات الشخصية', authority: 'ANPDP', category: 'data_protection', frequency: 'on_event', owner_name: 'Amel', next_due_on: null, status: 'draft', verified: false, origin: 'example', source_ref: null, suggested_ref: 'Loi n° 18-07 du 10 juin 2018', days_left: null, overdue: false, created_by: 'u9', last_edited_by: null, ...o });
  const sum = { active: 0, overdue: 0, due_soon: 0, unverified_drafts: 1 };
  it('a draft says it does not count; a legal reviewer verifies it with a reference and a note', async () => {
    let list = [ob({})];
    const api = fakeApi(base(['compliance.read', 'compliance.verify'], { 'GET /admin/compliance': () => ({ body: list }), 'GET /admin/compliance/summary': () => ({ body: sum }),
      'POST /admin/compliance/o1/verify': () => { list = [ob({ status: 'active', verified: true, source_ref: 'Loi 18-07, art. 12' })]; return { body: { id: 'o1', status: 'active' } }; } }));
    const { container } = mount('/compliance');
    const card = await found(container, 'data-id', 'o1');
    expect(card).toHaveTextContent(dz['cmp.not_counted']); expect(card).toHaveTextContent('Loi n° 18-07'); expect(card).toHaveTextContent(dz['cmp.status.draft']);
    expect(screen.getByText(dz['cmp.disclaimer'])).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: dz['cmp.verify'] }));
    fireEvent.change(screen.getByLabelText(dz['cmp.f.source']), { target: { value: 'Loi 18-07, art. 12' } });
    fireEvent.change(screen.getByLabelText(dz['cmp.f.note']), { target: { value: 'Declaration required before processing' } });
    fireEvent.click(screen.getByRole('button', { name: dz['common.save'] }));
    await waitFor(() => expect(row(container, 'data-id', 'o1')).toHaveTextContent(dz['cmp.status.active']));
    expect(api.calls.find(c => c.path === '/admin/compliance/o1/verify')!.body).toEqual({ sourceRef: 'Loi 18-07, art. 12', note: 'Declaration required before processing' });
  });
  it('the person who wrote or last edited an obligation is told someone else must verify it, and gets no button', async () => {
    fakeApi(base(['compliance.read', 'compliance.verify'], { 'GET /admin/compliance': () => ({ body: [ob({ created_by: 'u1' })] }), 'GET /admin/compliance/summary': () => ({ body: sum }) }));
    const { container } = mount('/compliance');
    const card = await found(container, 'data-id', 'o1');
    expect(card).toHaveTextContent(dz['cmp.cannot_verify_own']); expect(within(card).queryByRole('button', { name: dz['cmp.verify'] })).toBeNull();
  });
  it('a filing on an active obligation sends the date, proof and optional next date', async () => {
    const api = fakeApi(base(['compliance.read', 'compliance.manage'], { 'GET /admin/compliance': () => ({ body: [ob({ status: 'active', verified: true, frequency: 'monthly', next_due_on: '2026-02-20', source_ref: 'Texte X' })] }), 'GET /admin/compliance/summary': () => ({ body: sum }), 'GET /admin/compliance/examples': () => ({ body: [] }), 'POST /admin/compliance/o1/complete': () => ({ body: { id: 'o1', status: 'active', nextDueOn: '2026-03-20' } }) }));
    const { container } = mount('/compliance');
    const card = await found(container, 'data-id', 'o1');
    fireEvent.click(within(card).getByRole('button', { name: dz['cmp.record_filing'] }));
    fireEvent.change(screen.getByLabelText(dz['cmp.f.filed_on']), { target: { value: '2026-02-18' } });
    fireEvent.change(screen.getByLabelText(dz['cmp.f.reference']), { target: { value: 'RCPT-77' } });
    fireEvent.click(screen.getByRole('button', { name: dz['common.save'] }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/compliance/o1/complete')).toBe(true));
    expect(api.calls.find(c => c.path === '/admin/compliance/o1/complete')!.body).toEqual({ filedOn: '2026-02-18', reference: 'RCPT-77' });
  });
  it('examples: already-imported ones cannot be picked again; importing sends only the chosen keys', async () => {
    const examples = [{ key: 'labour_relations', category: 'labour', authority: 'Inspection du travail', suggestedFrequency: 'on_event', suggestedRef: null, title: 'علاقات العمل', description: 'd', imported: false }, { key: 'periodic_tax_return', category: 'tax', authority: 'DGI', suggestedFrequency: 'custom', suggestedRef: null, title: 'G50', description: 'd', imported: true }];
    const api = fakeApi(base(['compliance.read', 'compliance.manage'], { 'GET /admin/compliance': () => ({ body: [] }), 'GET /admin/compliance/summary': () => ({ body: sum }), 'GET /admin/compliance/examples': () => ({ body: examples }), 'POST /admin/compliance/examples/import': () => ({ body: { imported: [{ key: 'labour_relations' }] } }) }));
    const { container } = mount('/compliance');
    fireEvent.click(await screen.findByRole('tab', { name: dz['cmp.tab.examples'] }));
    const done = await found(container, 'data-key', 'periodic_tax_return');
    expect(within(done).getByRole('checkbox')).toBeDisabled();
    expect(screen.getByRole('button', { name: dz['cmp.ex.import'].replace('{n}', '0') })).toBeDisabled();
    fireEvent.click(within(row(container, 'data-key', 'labour_relations')).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: dz['cmp.ex.import'].replace('{n}', '1') }));
    expect(await screen.findByText(dz['cmp.ex.done'].replace('{n}', '1'))).toBeInTheDocument();
    expect(api.calls.find(c => c.path === '/admin/compliance/examples/import')!.body).toEqual({ keys: ['labour_relations'] });
  });
  it('without the manage permission there is no example library tab', async () => {
    fakeApi(base(['compliance.read'], { 'GET /admin/compliance': () => ({ body: [] }), 'GET /admin/compliance/summary': () => ({ body: sum }) }));
    mount('/compliance'); await screen.findByText(dz['cmp.empty']);
    expect(screen.queryByRole('tab', { name: dz['cmp.tab.examples'] })).toBeNull();
  });
});

describe('users and roles', () => {
  const users = [
    { id: 'u1', email: 'boss@co.dz', full_name: 'Samira B.', preferred_language: 'dz', status: 'active', roles: [{ code: 'ceo', name: 'CEO', scopeType: 'company', scopeId: null }] },
    { id: 'u2', email: 'karim@co.dz', full_name: 'Karim', preferred_language: 'fr', status: 'active', roles: [{ code: 'branch_manager', name: 'Branch manager', scopeType: 'branch', scopeId: 'b1' }] },
  ];
  const all = ['identity.users.read', 'identity.users.create', 'identity.users.suspend', 'identity.roles.request'];
  const routes = (extra: Record<string, any> = {}) => base(all, { 'GET /users': () => ({ body: users }), 'GET /roles': () => ({ body: [{ code: 'ap_clerk', name: 'AP clerk', permissions: ['procurement.invoice.record', 'procurement.read'] }] }), 'GET /branches': () => ({ body: [{ id: 'b1', name: 'Oran' }] }), ...extra });
  it('lists staff only, with roles and their branch, and offers no suspend button on my own account', async () => {
    const api = fakeApi(routes());
    const { container } = mount('/users');
    await screen.findByText('Karim');
    expect(api.calls.find(c => c.path.startsWith('/users'))!.path).toBe('/users?type=staff');
    expect(row(container, 'data-id', 'u2')).toHaveTextContent('Branch manager (Oran)');
    expect(within(row(container, 'data-id', 'u1')).queryByRole('button', { name: dz['usr.suspend'] })).toBeNull();
    expect(within(row(container, 'data-id', 'u2')).getByRole('button', { name: dz['usr.suspend'] })).toBeInTheDocument();
  });
  it('a role is requested, not given: the request goes to approvals with scope and reason', async () => {
    const api = fakeApi(routes({ 'POST /role-requests': () => ({ status: 201, body: { id: 'req1' } }) }));
    const { container } = mount('/users');
    const r = await found(container, 'data-id', 'u2');
    fireEvent.click(within(r).getByRole('button', { name: dz['usr.request_role'] }));
    await waitFor(() => expect((within(r).getByLabelText(dz['usr.role']) as HTMLSelectElement).options.length).toBe(2));
    fireEvent.change(within(r).getByLabelText(dz['usr.role']), { target: { value: 'ap_clerk' } });
    expect(within(r).getByText(dz['usr.role_allows'].replace('{n}', '2'))).toBeInTheDocument();
    fireEvent.change(within(r).getByLabelText(dz['usr.scope']), { target: { value: 'branch' } });
    fireEvent.change(within(r).getByLabelText(dz['usr.branch']), { target: { value: 'b1' } });
    fireEvent.change(within(r).getByLabelText(dz['set.reason']), { target: { value: 'Covers invoices in Oran' } });
    fireEvent.click(within(r).getByRole('button', { name: dz['usr.send_request'] }));
    expect(await screen.findByText(dz['usr.role_requested'])).toBeInTheDocument();
    expect(api.calls.find(c => c.path === '/role-requests')!.body).toEqual({ userId: 'u2', roleCode: 'ap_clerk', scopeType: 'branch', scopeId: 'b1', reason: 'Covers invoices in Oran' });
  });
  it('creates an account (e-mail lower-cased) and suspends another with a reason', async () => {
    const api = fakeApi(routes({ 'POST /users': () => ({ status: 201, body: { id: 'u3' } }), 'PATCH /users/u2/status': () => ({ body: {} }) }));
    const { container } = mount('/users');
    await screen.findByText('Karim');
    fireEvent.click(screen.getByText(dz['usr.new']));
    fireEvent.change(screen.getByLabelText(dz['usr.name']), { target: { value: 'Nadia' } });
    fireEvent.change(screen.getByLabelText(dz['usr.email']), { target: { value: ' Nadia@Co.DZ ' } });
    fireEvent.change(screen.getByLabelText(dz['usr.first_password']), { target: { value: 'first-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: dz['usr.create'] }));
    expect(await screen.findByText(dz['usr.created'].replace('{name}', 'Nadia'))).toBeInTheDocument();
    expect(api.calls.find(c => c.method === 'POST' && c.path === '/users')!.body).toEqual({ fullName: 'Nadia', email: 'nadia@co.dz', password: 'first-password-123', language: 'dz' });
    const r = row(container, 'data-id', 'u2');
    fireEvent.click(within(r).getByRole('button', { name: dz['usr.suspend'] }));
    fireEvent.change(within(r).getByLabelText(dz['set.reason']), { target: { value: 'Left the company' } });
    fireEvent.click(within(r).getAllByRole('button', { name: dz['usr.suspend'] }).at(-1)!);
    await waitFor(() => expect(api.calls.some(c => c.path === '/users/u2/status')).toBe(true));
    expect(api.calls.find(c => c.path === '/users/u2/status')!.body).toEqual({ status: 'suspended', reason: 'Left the company' });
  });
});
