import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import { jobBody } from '../pages/services';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const dir = [{ id: 'u1', full_name: 'Samira B.' }, { id: 'u9', full_name: 'Agent IT' }];
const base = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), 'GET /staff/directory': () => ({ body: dir }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const btn = (scope: HTMLElement, name: string) => within(scope).queryByRole('button', { name });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const tab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

const tickets = [
  { id: 't1', ticket_no: 'IT-1', title: 'Imprimante', kind: 'incident', category: 'hardware', priority: 'medium', status: 'resolved', requester_id: 'u1', assignee_id: 'u9' },
  { id: 't2', ticket_no: 'IT-2', title: 'Accès compta', kind: 'request', category: 'access', priority: 'high', status: 'new', requester_id: 'u7', resolve_breached: true },
  { id: 't3', ticket_no: 'IT-3', title: 'Wifi', kind: 'incident', category: 'network', priority: 'low', status: 'resolved', requester_id: 'u7' },
  { id: 't4', ticket_no: 'IT-4', title: 'Souris', kind: 'request', category: 'hardware', priority: 'low', status: 'new', requester_id: 'u1' },
];

describe('IT service desk', () => {
  it('any staff member can open a request; the requester confirms or reopens their own solved request; no agent buttons', async () => {
    const api = fakeApi(base([], { 'GET /admin/it/tickets': () => ({ body: [tickets[0], tickets[3]] }), 'POST /admin/it/tickets': () => ({ status: 201, body: {} }), 'POST /admin/it/tickets/t1/close': () => ({ body: {} }) }));
    const { container } = mount('/it');
    const nav = await screen.findByRole('navigation'); expect(within(nav).getByText(dz['nav.it'])).toBeInTheDocument();
    const t1 = await found(container, '[data-row="t1"]');
    expect(btn(t1, dz['it.confirm_close'])).toBeInTheDocument(); expect(btn(t1, dz['it.reopen'])).toBeInTheDocument(); expect(btn(t1, dz['it.assign'])).toBeNull();
    expect(screen.queryByRole('tab', { name: dz['it.summary'] })).toBeNull();
    const t4 = container.querySelector('[data-row="t4"]') as HTMLElement; expect(btn(t4, dz['it.assign'])).toBeNull(); expect(btn(t4, dz['it.cancel'])).toBeInTheDocument();
    expect(screen.queryByLabelText(dz['it.breached'])).toBeNull(); // agents-only filters
    const f = screen.getByRole('form', { name: dz['it.create'] });
    fill(f, dz['it.kind'], 'incident'); fill(f, dz['tk.category'], 'software'); fill(f, dz['tk.subject'], 'Excel plante'); fill(f, dz['it.description'], 'Il se ferme à chaque ouverture de fichier.');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ kind: 'incident', category: 'software', title: 'Excel plante', description: 'Il se ferme à chaque ouverture de fichier.' }));
    fireEvent.click(btn(t1, dz['it.confirm_close'])!); fireEvent.submit(screen.getByRole('form', { name: dz['it.confirm_close'] }));
    await waitFor(() => expect(sent(api)[1]?.path).toBe('/admin/it/tickets/t1/close'));
  });
  it('an agent sees late requests, assigns them, and cannot close someone else\'s request for them', async () => {
    const api = fakeApi(base(['it.read', 'it.agent'], { 'GET /admin/it/tickets': () => ({ body: tickets }), 'POST /admin/it/tickets/t2/assign': () => ({ body: {} }) }));
    const { container } = mount('/it');
    const t2 = await found(container, '[data-row="t2"]');
    expect(t2).toHaveTextContent(dz['common.yes']); // late
    expect(btn(t2, dz['it.cancel'])).toBeNull(); expect(btn(container.querySelector('[data-row="t3"]') as HTMLElement, dz['it.confirm_close'])).toBeNull(); // only the requester confirms expect(btn(container.querySelector('[data-row="t1"]') as HTMLElement, dz['it.assign'])).toBeNull();
    fireEvent.change(screen.getByLabelText(dz['it.breached']), { target: { value: 'true' } });
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/it/tickets?breached=true')).toBe(true));
    fireEvent.click(btn(await found(container, '[data-row="t2"]'), dz['it.assign'])!);
    const f = screen.getByRole('form', { name: dz['it.assign'] }); fill(f, dz['it.assignee'], 'u9'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ assigneeId: 'u9' }));
  });
  it('problems: an agent links only incidents, writes a workaround and the root cause; the incident shows the workaround', async () => {
    const prb = { id: 'p1', problem_no: 'PRB-00001', title: 'Imprimantes', priority: 'high', status: 'open', incidents: 1, open_incidents: 1 };
    const api = fakeApi(base(['it.read', 'it.agent'], { 'GET /admin/it/tickets': () => ({ body: tickets }), 'GET /admin/it/problems': () => ({ body: [prb] }),
      'POST /admin/it/problems/p1/link': () => ({ body: {} }), 'POST /admin/it/problems/p1/known-error': () => ({ body: {} }), 'POST /admin/it/problems/p1/resolve': () => ({ body: {} }),
      'GET /admin/it/tickets/t3': () => ({ body: { ...tickets[2], description: 'Coupures', events: [] } }), 'GET /admin/it/tickets/t3/problem': () => ({ body: { id: 'p1', problem_no: 'PRB-00001', title: 'Imprimantes', status: 'known_error', workaround: 'Redémarrer le switch.' } }) }));
    const { container } = mount('/it');
    fireEvent.click(btn(await found(container, '[data-row="t3"]'), dz['common.details'])!);
    expect(await found(container, '[data-problem]')).toHaveTextContent('Redémarrer le switch.');
    await tab(dz['prb.title']);
    const row = await found(container, '[data-row="p1"]');
    fireEvent.click(btn(row, dz['prb.link'])!);
    const lf = screen.getByRole('form', { name: dz['prb.link'] });
    const options = within(lf).getAllByRole('option').map(o => o.textContent);
    expect(options.some(o => o?.includes('IT-1'))).toBe(true); expect(options.some(o => o?.includes('IT-2'))).toBe(false);   // requests are not offered
    fill(lf, dz['prb.incident'], 't1'); fireEvent.submit(lf);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/it/problems/p1/link')?.body).toEqual({ ticketId: 't1' }));
    fireEvent.click(btn(await found(container, '[data-row="p1"]'), dz['prb.resolve'])!);
    const rf = screen.getByRole('form', { name: dz['prb.resolve'] }); fill(rf, dz['prb.root_cause'], 'Firmware du switch qui redémarre la nuit.'); fireEvent.submit(rf);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/it/problems/p1/resolve')?.body).toEqual({ rootCause: 'Firmware du switch qui redémarre la nuit.' }));
  });
  it('the overview says when an average cannot be measured and when no target is set', async () => {
    fakeApi(base(['it.read'], { 'GET /admin/it/tickets': () => ({ body: [] }), 'GET /admin/it/tickets/summary': () => ({ body: { open: 0, unassigned_new: 0, open_past_resolve_due: 0, open_without_response_past_due: 0, without_target: 0, avg_resolve_minutes_elapsed: null } }), 'GET /admin/it/targets': () => ({ body: [] }) }));
    mount('/it'); await tab(dz['it.summary']);
    expect(await screen.findByText(dz['rep.not_measurable'])).toBeInTheDocument(); expect(screen.getByText(dz['it.no_targets'])).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: dz['it.set_target'] })).toBeNull();
  });
  it('an emergency change is reviewed afterwards by an approver; a normal one is not', async () => {
    fakeApi(base(['it.read', 'it.change.approve'], { 'GET /admin/it/tickets': () => ({ body: [] }), 'GET /admin/it/changes': () => ({ body: [{ id: 'c1', change_no: 'CH-1', title: 'Patch', kind: 'emergency', status: 'completed', reviewed_at: null }, { id: 'c2', change_no: 'CH-2', title: 'Upgrade', kind: 'normal', status: 'completed' }] }) }));
    const { container } = mount('/it'); await tab(dz['ch.title']);
    expect(btn(await found(container, '[data-row="c1"]'), dz['ch.review'])).toBeInTheDocument();
    expect(btn(container.querySelector('[data-row="c2"]') as HTMLElement, dz['ch.review'])).toBeNull();
  });
});

describe('coupons and loyalty', () => {
  it('statuses follow the dates; pause only active, resume only paused, submit only drafts', async () => {
    fakeApi(base(['promotions.read', 'promotions.manage'], { 'GET /admin/promotions': () => ({ body: [
      { id: 'p1', code: 'RAMADAN', title: 'R', kind: 'percent', value: '10', status: 'active', effective_status: 'expired' },
      { id: 'p2', code: 'NEW', title: 'N', kind: 'fixed', value: '200', status: 'active', effective_status: 'active' },
      { id: 'p3', code: 'OFF', title: 'O', kind: 'fixed', value: '200', status: 'paused', effective_status: 'paused' },
      { id: 'p4', code: 'DRAFT', title: 'D', kind: 'fixed', value: '200', status: 'draft', effective_status: 'draft' }] }) }));
    const { container } = mount('/promotions');
    const p1 = await found(container, '[data-row="p1"]'); expect(p1).toHaveTextContent(dz['pr2.st.expired']); expect(p1).toHaveTextContent('10%');
    expect(btn(container.querySelector('[data-row="p2"]') as HTMLElement, dz['pr2.pause'])).toBeInTheDocument();
    expect(btn(container.querySelector('[data-row="p3"]') as HTMLElement, dz['pr2.resume'])).toBeInTheDocument(); expect(btn(container.querySelector('[data-row="p3"]') as HTMLElement, dz['pr2.pause'])).toBeNull();
    expect(btn(container.querySelector('[data-row="p4"]') as HTMLElement, dz['ct.submit'])).toBeInTheDocument(); expect(btn(p1, dz['ct.submit'])).toBeNull();
  });
  it('loyalty points are adjusted from the customer row, as a whole number with a reason', async () => {
    const api = fakeApi(base(['crm.read', 'promotions.manage'], { 'GET /admin/crm/customers': () => ({ body: [{ id: 'k1', full_name: 'Karim', phone: '0550', segments: [] }] }), 'POST /admin/promotions/loyalty/adjust': () => ({ body: {} }) }));
    const { container } = mount('/customers');
    fireEvent.click(btn(await found(container, '[data-row="k1"]'), dz['crm.adjust_points'])!);
    const f = screen.getByRole('form', { name: dz['crm.adjust_points'] }); fill(f, dz['crm.points'], '-50'); fill(f, dz['f.reason'], 'Commande annulée'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ customerId: 'k1', points: -50, note: 'Commande annulée' }));
  });
  it('without the promotions permission the customer row has no points button', async () => {
    fakeApi(base(['crm.read'], { 'GET /admin/crm/customers': () => ({ body: [{ id: 'k1', full_name: 'Karim', phone: '0550', segments: [] }] }) }));
    const { container } = mount('/customers');
    expect(btn(await found(container, '[data-row="k1"]'), dz['crm.adjust_points'])).toBeNull();
  });
});

describe('scheduler', () => {
  it('jobBody sends only the schedule of the chosen kind', () => {
    expect(jobBody({ enabled: true, kind: 'daily', dailyAt: '07:30', intervalMinutes: '60' })).toEqual({ enabled: true, dailyAt: '07:30' });
    expect(jobBody({ enabled: false, kind: 'interval', dailyAt: '07:30', intervalMinutes: '60' })).toEqual({ enabled: false, intervalMinutes: 60 });
    expect(jobBody({ enabled: true, kind: 'interval', intervalMinutes: '' })).toEqual({ enabled: true });
  });
  it('a reader sees jobs and runs without buttons; a manager changes a schedule starting from the current one', async () => {
    const jobs = [{ key: 'contracts.expiry', title: 'Contract expiry check', enabled: true, schedule_kind: 'daily', daily_at: '08:00', last_status: 'error', consecutive_failures: 2 }];
    fakeApi(base(['workflow.read'], { 'GET /admin/workflow/jobs': () => ({ body: jobs }) }));
    let m = mount('/scheduler');
    const row = await found(m.container, '[data-row="contracts.expiry"]'); expect(row).toHaveTextContent(dz['job.st.error']); expect(within(row).queryAllByRole('button')).toHaveLength(0);
    m.unmount();
    const api = fakeApi(base(['workflow.read', 'workflow.manage'], { 'GET /admin/workflow/jobs': () => ({ body: jobs }), 'POST /admin/workflow/jobs/contracts.expiry/config': () => ({ body: {} }) }));
    m = mount('/scheduler');
    fireEvent.click(btn(await found(m.container, '[data-row="contracts.expiry"]'), dz['job.configure'])!);
    const f = screen.getByRole('form', { name: dz['job.configure'] });
    expect((within(f).getByLabelText(dz['job.at']) as HTMLInputElement).value).toBe('08:00');
    fill(f, dz['job.at'], '06:15'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ enabled: true, dailyAt: '06:15' }));
  });
});
