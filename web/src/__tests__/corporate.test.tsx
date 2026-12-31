import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const dir = [{ id: 'u1', full_name: 'Samira B.' }, { id: 'u2', full_name: 'Omar K.' }];
const base = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), 'GET /staff/directory': () => ({ body: dir }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const btn = (scope: HTMLElement, name: string) => within(scope).queryByRole('button', { name });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const tab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

describe('contracts and assets', () => {
  const contracts = [
    { id: 'c1', contract_no: 'CT-1', title: 'Bail dépôt', kind: 'lease', owner_id: 'u2', status: 'draft', effective_status: 'draft' },
    { id: 'c2', contract_no: 'CT-2', title: 'Transport', kind: 'service', owner_id: 'u2', status: 'active', effective_status: 'expired', end_date: '2026-01-01', renewal_notice_due: false },
  ];
  const routes = (perms: string[], extra: Record<string, any> = {}) => base(perms, { 'GET /admin/contracts': () => ({ body: contracts }), 'GET /admin/assets/categories': () => ({ body: [{ id: 'k1', code: 'IT', name: 'Informatique' }] }),
    'GET /admin/assets/holders': () => ({ body: [{ id: 'e1', full_name: 'Amina K.', employee_no: 'EMP-1' }] }),
    'GET /admin/assets': () => ({ body: [{ id: 'a1', asset_no: 'AS-1', name: 'Laptop', category_id: 'k1', status: 'in_stock' }, { id: 'a2', asset_no: 'AS-2', name: 'Phone', category_id: 'k1', status: 'assigned', held_by: 'Amina K.' }] }), ...extra });
  it('the manager submits drafts; only an approver terminates; a contract past its end is shown as such; owners have names', async () => {
    fakeApi(routes(['contracts.read', 'contracts.manage']));
    let m = mount('/contracts');
    const c1 = await found(m.container, '[data-row="c1"]'); const c2 = m.container.querySelector('[data-row="c2"]') as HTMLElement;
    await waitFor(() => expect(c1).toHaveTextContent('Omar K.'));
    expect(btn(c1, dz['ct.submit'])).toBeInTheDocument(); expect(btn(c2, dz['ct.submit'])).toBeNull();
    expect(c2).toHaveTextContent(dz['ct.st.expired']); expect(btn(c2, dz['ct.amend'])).toBeInTheDocument(); expect(btn(c2, dz['ct.terminate'])).toBeNull();
    m.unmount();
    fakeApi(routes(['contracts.read', 'contracts.approve']));
    m = mount('/contracts');
    expect(btn(await found(m.container, '[data-row="c2"]'), dz['ct.terminate'])).toBeInTheDocument();
    expect(btn(m.container.querySelector('[data-row="c1"]') as HTMLElement, dz['ct.submit'])).toBeNull();
  });
  it('an asset in stock is handed to a person picked from the active staff list; disposal needs its own permission', async () => {
    const api = fakeApi(routes(['assets.read', 'assets.manage'], { 'POST /admin/assets/a1/assign': () => ({ body: {} }) }));
    const { container } = mount('/contracts');
    const a1 = await found(container, '[data-row="a1"]'); const a2 = container.querySelector('[data-row="a2"]') as HTMLElement;
    await waitFor(() => expect(a1).toHaveTextContent('Informatique'));
    expect(btn(a2, dz['as.assign'])).toBeNull(); expect(btn(a2, dz['as.return'])).toBeInTheDocument(); expect(btn(a1, dz['as.dispose'])).toBeNull();
    fireEvent.click(btn(a1, dz['as.assign'])!);
    const f = screen.getByRole('form', { name: dz['as.assign'] });
    await waitFor(() => expect([...(within(f).getByLabelText(dz['as.to']) as HTMLSelectElement).options].map(o => o.value)).toEqual(['', 'e1']));
    fill(f, dz['as.to'], 'e1'); fill(f, dz['as.condition'], 'Neuf, chargeur inclus'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ employeeId: 'e1', conditionOut: 'Neuf, chargeur inclus' }));
  });
});

describe('clause library', () => {
  it('approved wording is added to a draft contract and shown as its own copy; nothing can be changed once the contract is not a draft', async () => {
    const k = { id: 'c1', contract_no: 'CT-1', title: 'Cartons', kind: 'supplier', counterparty: 'Cartons SARL', effective_status: 'draft', status: 'draft' };
    let inContract: any[] = [];
    const api = fakeApi(base(['contracts.read', 'contracts.manage'], { 'GET /admin/contracts': () => ({ body: [k] }), 'GET /admin/contracts/c1': () => ({ body: { ...k, versions: [], amendments: [] } }),
      'GET /admin/contracts/c1/clauses': () => ({ body: inContract }), 'GET /admin/contract-clauses': () => ({ body: [{ id: 'k1', code: 'payment_30', title: 'Paiement 30 jours', language: 'fr', approved_version: 2 }] }),
      'POST /admin/contracts/c1/clauses': () => { inContract = [{ clause_id: 'k1', code: 'payment_30', title: 'Paiement 30 jours', version_no: 2, position: 1, body: 'Le paiement est dû à 30 jours.' }]; return { status: 201, body: {} }; },
      'GET /files?purpose=contract_document&entityId=c1': () => ({ body: [] }) }));
    let m = mount('/contracts');
    fireEvent.click(btn(await found(m.container, '[data-row="c1"]'), dz['common.details'])!);
    const box = await found(m.container, '[data-clauses]');
    const f = await waitFor(() => within(box).getByRole('form', { name: dz['cl.add'] }));
    await within(f).findByRole('option', { name: 'Paiement 30 jours (fr, v2)' });
    fill(f, dz['cl.add'], 'k1'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/contracts/c1/clauses')?.body).toEqual({ clauseId: 'k1' }));
    expect(await within(box).findByText('Le paiement est dû à 30 jours.')).toBeInTheDocument();
    m.unmount();
    fakeApi(base(['contracts.read', 'contracts.manage'], { 'GET /admin/contracts': () => ({ body: [{ ...k, status: 'active', effective_status: 'active' }] }), 'GET /admin/contracts/c1': () => ({ body: { ...k, status: 'active', versions: [], amendments: [] } }),
      'GET /admin/contracts/c1/clauses': () => ({ body: inContract }), 'GET /files?purpose=contract_document&entityId=c1': () => ({ body: [] }) }));
    m = mount('/contracts');
    fireEvent.click(btn(await found(m.container, '[data-row="c1"]'), dz['common.details'])!);
    const ro = await found(m.container, '[data-clauses]');
    expect(await within(ro).findByText(dz['cl.frozen_contract'])).toBeInTheDocument();
    expect(within(ro).queryByRole('form', { name: dz['cl.add'] })).toBeNull(); expect(within(ro).queryByRole('button', { name: dz['cl.remove'] })).toBeNull();
  });
});

describe('policies', () => {
  const pol = { id: 'p1', policy_no: 'POL-1', title: 'Charte', category: 'conduct', mandatory: true, current_version: 1 };
  const withDraft = { ...pol, versions: [{ version_no: 1, status: 'published', summary: 'v1' }, { version_no: 2, status: 'draft', summary: 'Mise à jour', body: 'Texte complet de la version deux de la charte.' }] };
  it('a draft can be edited (starting from its text) and sent; a new version is offered only when there is no draft; coverage is counted', async () => {
    const api = fakeApi(base(['governance.read', 'governance.manage'], { 'GET /admin/governance/policies': () => ({ body: [pol] }), 'GET /admin/governance/policies/p1': () => ({ body: withDraft }),
      'GET /admin/governance/policies/p1/coverage': () => ({ body: { required: 5, acknowledged: 3, missing: [{ id: 'u2', name: 'Omar K.' }] } }), 'POST /admin/governance/policies/p1/draft': () => ({ body: {} }) }));
    const { container } = mount('/governance');
    fireEvent.click(btn(await found(container, '[data-row="p1"]'), dz['common.details'])!);
    await screen.findByRole('button', { name: dz['pol.submit'] });
    expect(screen.queryByRole('button', { name: dz['pol.new_version'] })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: dz['pol.edit_draft'] }));
    const f = screen.getByRole('form', { name: dz['pol.edit_draft'] });
    expect((within(f).getByLabelText(dz['pol.summary']) as HTMLInputElement).value).toBe('Mise à jour');
    fill(f, dz['pol.summary'], 'Mise à jour 2026'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ summary: 'Mise à jour 2026', body: 'Texte complet de la version deux de la charte.' }));
    fireEvent.click(screen.getByRole('button', { name: dz['pol.coverage'] }));
    expect(await screen.findByText(dz['pol.coverage_n'].replace('{a}', '3').replace('{n}', '5'))).toBeInTheDocument();
  });
  it('the audience is shown; a policy manager picks departments with a reason; without the permission nothing can be changed', async () => {
    let detail: any = { ...withDraft, audience: [], departments: [{ id: 'd1', name: 'Cuisine' }, { id: 'd2', name: 'Bureau' }] };
    const api = fakeApi(base(['governance.read', 'governance.manage'], { 'GET /admin/governance/policies': () => ({ body: [pol] }), 'GET /admin/governance/policies/p1': () => ({ body: detail }),
      'PUT /admin/governance/policies/p1/audience': (b: any) => { detail = { ...detail, audience: [{ id: 'd1', name: 'Cuisine' }] }; return { body: { everyone: b.departmentIds.length === 0 } }; } }));
    let m = mount('/governance');
    fireEvent.click(btn(await found(m.container, '[data-row="p1"]'), dz['common.details'])!);
    const box = await found(m.container, '[data-audience]');
    expect(box).toHaveTextContent(dz['pol.audience_all']);
    fireEvent.click(within(box).getByRole('button', { name: dz['pol.audience_change'] }));
    const f = within(box).getByRole('form', { name: dz['pol.audience_change'] });
    fireEvent.click(within(f).getByLabelText('Cuisine')); fill(f, dz['f.reason'], 'Hygiène alimentaire'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/governance/policies/p1/audience')?.body).toEqual({ departmentIds: ['d1'], reason: 'Hygiène alimentaire' }));
    await waitFor(() => expect(m.container.querySelector('[data-audience]')).toHaveTextContent('Cuisine'));
    m.unmount();
    fakeApi(base(['governance.read'], { 'GET /admin/governance/policies': () => ({ body: [pol] }), 'GET /admin/governance/policies/p1': () => ({ body: { ...detail, departments: [{ id: 'd1', name: 'Cuisine' }] } }) }));
    m = mount('/governance');
    fireEvent.click(btn(await found(m.container, '[data-row="p1"]'), dz['common.details'])!);
    const ro = await found(m.container, '[data-audience]'); expect(ro).toHaveTextContent('Cuisine');
    expect(within(ro).queryByRole('button', { name: dz['pol.audience_change'] })).toBeNull();
  });
  it('the account page lists policies to read; reading then acknowledging records it', async () => {
    let pending = [{ id: 'p1', policy_no: 'POL-1', title: 'Charte', version: 1 }];
    const api = fakeApi(base([], { 'GET /admin/governance/policies/pending-for-me': () => ({ body: pending }), 'GET /admin/hr/interviews/mine': () => ({ body: [] }), 'GET /admin/internal-audit/mine': () => ({ body: { findings: [], actions: [] } }),
      'GET /admin/governance/policies/p1/read': () => ({ body: { id: 'p1', title: 'Charte', summary: 'Résumé', body: 'Article 1. Respect.', published_at: '2026-01-01' } }),
      'POST /admin/governance/policies/p1/acknowledge': () => { pending = []; return { body: {} }; } }));
    const { container } = mount('/account');
    fireEvent.click(btn(await found(container, '[data-policy="p1"]'), dz['pol.read'])!);
    expect(await screen.findByText('Article 1. Respect.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: dz['pol.acknowledge'] }));
    await waitFor(() => expect(sent(api)[0]?.path).toBe('/admin/governance/policies/p1/acknowledge'));
    expect(await screen.findByText(dz['pol.acknowledged'].replace('{title}', 'Charte'))).toBeInTheDocument();
  });
});

describe('risks', () => {
  const risks = [{ id: 'r1', risk_no: 'RK-1', title: 'Vol en caisse', category: 'financial', owner_id: 'u1', likelihood: 3, impact: 4, score: 12, high: true, status: 'open' }, { id: 'r2', risk_no: 'RK-2', title: 'Ancien', category: 'other', likelihood: 1, impact: 1, score: 1, status: 'closed' }];
  it('a new risk sends likelihood and impact as numbers; reassessing starts from the current values; closed risks offer nothing', async () => {
    const api = fakeApi(base(['risks.read', 'risks.manage'], { 'GET /admin/risks': () => ({ body: risks }), 'POST /admin/risks': () => ({ status: 201, body: {} }), 'POST /admin/risks/r1/reassess': () => ({ body: {} }) }));
    const { container } = mount('/governance');
    const r1 = await found(container, '[data-row="r1"]'); expect(r1).toHaveTextContent('3×4 = 12');
    expect(btn(container.querySelector('[data-row="r2"]') as HTMLElement, dz['rk.reassess'])).toBeNull();
    const f = screen.getByRole('form', { name: dz['rk.create'] });
    fill(f, dz['ct.title_f'], 'Panne serveur'); fill(f, dz['pol.category'], 'operational'); fill(f, dz['rk.likelihood'], '2'); fill(f, dz['rk.impact'], '5'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ title: 'Panne serveur', category: 'operational', likelihood: 2, impact: 5 }));
    fireEvent.click(btn(r1, dz['rk.reassess'])!);
    const g = screen.getByRole('form', { name: dz['rk.reassess'] });
    expect((within(g).getByLabelText(dz['rk.likelihood']) as HTMLSelectElement).value).toBe('3');
    fill(g, dz['rk.impact'], '2'); fill(g, dz['cor.note'], 'Double comptage mis en place'); fireEvent.submit(g);
    await waitFor(() => expect(sent(api)[1]?.body).toEqual({ likelihood: 3, impact: 2, note: 'Double comptage mis en place' }));
  });
  it('a treatment can be marked done by its owner only; the heat map counts risks per cell', async () => {
    fakeApi(base(['risks.read', 'risks.manage'], { 'GET /admin/risks': () => ({ body: risks }), 'GET /admin/risks/heatmap': () => ({ body: { cells: [{ likelihood: 3, impact: 4, n: 2, risks: ['RK-1', 'RK-7'] }] } }),
      'GET /admin/risks/r1': () => ({ body: { ...risks[0], reviews: [], treatments: [{ id: 't1', action: 'Coffre', owner_id: 'u1', due_on: '2026-04-01', status: 'open' }, { id: 't2', action: 'Caméra', owner_id: 'u2', due_on: '2026-04-01', status: 'open' }] } }) }));
    const { container } = mount('/governance');
    fireEvent.click(btn(await found(container, '[data-row="r1"]'), dz['common.details'])!);
    expect(btn(await found(container, '[data-treatment="t1"]'), dz['rk.complete'])).toBeInTheDocument();
    expect(btn(container.querySelector('[data-treatment="t2"]') as HTMLElement, dz['rk.complete'])).toBeNull(); // u1 is signed in; t2 belongs to Omar
    await tab(dz['rk.heatmap']);
    expect(await found(container, '[data-cell="3-4"]')).toHaveTextContent('2');
    expect(container.querySelector('[data-cell="4-3"]')).toHaveTextContent('');
  });
});

describe('internal audit', () => {
  const eng = (status: string) => ({ id: 'g1', ref_no: 'IA-1', title: 'Caisse', status, scope: 'Caisses Alger', findings: [{ id: 'f1', finding_no: 'F-1', title: 'Pas de double signature', description: 'x', severity: 'high', status: 'open', auditee_id: 'u2', actions: [{ id: 'a1', action: 'Signer', owner_id: 'u2', due_on: '2026-04-01', status: 'done' }, { id: 'a2', action: 'Former', owner_id: 'u2', due_on: '2026-05-01', status: 'open' }] }] });
  it('findings are raised only during fieldwork or reporting; verifying sends the decision as a yes/no with a note', async () => {
    let status = 'planned';
    const api = fakeApi(base(['ia.read', 'ia.manage'], { 'GET /admin/internal-audit/engagements': () => ({ body: [{ id: 'g1', ref_no: 'IA-1', title: 'Caisse', status, lead_id: 'u1' }] }), 'GET /admin/internal-audit/engagements/g1': () => ({ body: eng(status) }), 'POST /admin/internal-audit/actions/a1/verify': () => ({ body: {} }) }));
    let m = mount('/governance'); await tab(dz['ia.engagements']);
    fireEvent.click(btn(await found(m.container, '[data-row="g1"]'), dz['common.details'])!);
    await found(m.container, '[data-finding="f1"]');
    expect(screen.queryByRole('button', { name: dz['ia.raise'] })).toBeNull();
    m.unmount(); status = 'fieldwork';
    m = mount('/governance'); await tab(dz['ia.engagements']);
    fireEvent.click(btn(await found(m.container, '[data-row="g1"]'), dz['common.details'])!);
    expect(await screen.findByRole('button', { name: dz['ia.raise'] })).toBeInTheDocument();
    expect(btn(await found(m.container, '[data-action="a2"]'), dz['ia.verify'])).toBeNull(); // nothing to verify before the owner reports it done
    fireEvent.click(btn(await found(m.container, '[data-action="a1"]'), dz['ia.verify'])!);
    const f = screen.getByRole('form', { name: dz['ia.verify'] }); fill(f, dz['cor.note'], 'Feuilles vues'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ accept: false, note: 'Feuilles vues' }));
  });
  it('the auditee answers and the action owner reports from the account page, without audit permissions', async () => {
    const api = fakeApi(base([], { 'GET /admin/governance/policies/pending-for-me': () => ({ body: [] }), 'GET /admin/hr/interviews/mine': () => ({ body: [] }),
      'GET /admin/internal-audit/mine': () => ({ body: { findings: [{ id: 'f1', ref_no: 'IA-1', finding_no: 'F-1', title: 'Pas de double signature', description: 'x', severity: 'high' }, { id: 'f2', ref_no: 'IA-1', finding_no: 'F-2', title: 'Clés', description: 'y', severity: 'low', management_response: 'Déjà corrigé.' }], actions: [{ id: 'a1', action: 'Signer', due_on: '2026-04-01', status: 'open' }] } }),
      'POST /admin/internal-audit/findings/f1/respond': () => ({ body: {} }), 'POST /admin/internal-audit/actions/a1/complete': () => ({ body: {} }) }));
    const { container } = mount('/account');
    const f2 = await found(container, '[data-my-finding="f2"]'); expect(f2).toHaveTextContent('Déjà corrigé.'); expect(btn(f2, dz['ia.respond'])).toBeNull();
    fireEvent.click(btn(await found(container, '[data-my-finding="f1"]'), dz['ia.respond'])!);
    const f = screen.getByRole('form', { name: dz['ia.respond'] }); fill(f, dz['ia.response'], 'Nous signerons chaque comptage.'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/admin/internal-audit/findings/f1/respond', body: { response: 'Nous signerons chaque comptage.' } }));
    fireEvent.click(btn(container.querySelector('[data-my-action="a1"]') as HTMLElement, dz['ia.complete'])!);
    const g = screen.getByRole('form', { name: dz['ia.complete'] }); fill(g, dz['ia.evidence'], 'Feuilles signées'); fireEvent.submit(g);
    await waitFor(() => expect(sent(api)[1]).toMatchObject({ path: '/admin/internal-audit/actions/a1/complete', body: { note: 'Feuilles signées' } }));
  });
});

describe('account page', () => {
  it('shows no policy or audit section when there is nothing to do', async () => {
    const api = fakeApi(base([], { 'GET /admin/governance/policies/pending-for-me': () => ({ body: [] }), 'GET /admin/hr/interviews/mine': () => ({ body: [] }), 'GET /admin/internal-audit/mine': () => ({ body: { findings: [], actions: [] } }) }));
    mount('/account');
    await waitFor(() => expect(['/admin/governance/policies/pending-for-me', '/admin/internal-audit/mine'].every(p => api.calls.some(c => c.path === p))).toBe(true));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText(dz['pol.to_read'])).toBeNull(); expect(screen.queryByText(dz['ia.mine'])).toBeNull();
  });
});

describe('menu', () => {
  it('a risk manager sees governance but not contracts', async () => {
    fakeApi(base(['risks.read'], { 'GET /admin/risks': () => ({ body: [] }) }));
    mount('/governance');
    const nav = await screen.findByRole('navigation');
    await waitFor(() => expect(within(nav).getByText(dz['nav.governance'])).toBeInTheDocument());
    expect(within(nav).queryByText(dz['nav.contracts'])).toBeNull();
    expect(screen.queryByRole('tab', { name: dz['pol.title'] })).toBeNull();
  });
});
