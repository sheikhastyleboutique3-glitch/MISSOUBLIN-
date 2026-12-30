import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const base = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

const orders = [
  { id: 'o1', order_no: 'ORD-00000001', status: 'ready', total: '1200.00', merchant_id: 'm1', merchant_name: 'Pizzeria Atlas', created_at: '2026-01-02T10:00:00Z' },
  { id: 'o2', order_no: 'ORD-00000002', status: 'completed', total: '900.00', merchant_id: 'm1', merchant_name: 'Pizzeria Atlas', created_at: '2026-01-02T11:00:00Z' },
  { id: 'o3', order_no: 'ORD-00000003', status: 'delivery_failed', total: '500.00', merchant_id: 'm1', merchant_name: 'Pizzeria Atlas', created_at: '2026-01-02T12:00:00Z' },
];

describe('orders', () => {
  it('filters by status through the server, translates statuses, and offers cancel only before delivery', async () => {
    const api = fakeApi(base(['orders.read', 'orders.manage'], { 'GET /admin/orders': () => ({ body: orders }) }));
    const { container } = mount('/orders');
    const r1 = await found(container, '[data-row="o1"]');
    expect(r1).toHaveTextContent(dz['ord.st.ready']); expect(r1).toHaveTextContent('Pizzeria Atlas');
    expect(within(r1).getByRole('button', { name: dz['ord.cancel'] })).toBeInTheDocument();
    expect(within(container.querySelector('[data-row="o2"]') as HTMLElement).queryByRole('button', { name: dz['ord.cancel'] })).toBeNull();
    expect(within(container.querySelector('[data-row="o3"]') as HTMLElement).getByRole('button', { name: dz['ord.retry'] })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(dz['f.status']), { target: { value: 'ready' } });
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/orders?status=ready')).toBe(true));
  });
  it('cancelling needs a reason and sends exactly {to: cancelled, reason}; the server refusal is shown on the row', async () => {
    let n = 0;
    const api = fakeApi(base(['orders.read', 'orders.manage'], { 'GET /admin/orders': () => ({ body: orders }), 'POST /admin/orders/o1/transition': () => (++n === 1 ? { status: 409, body: { code: 'transition_not_allowed', message: 'هاد التبديل ماشي مسموح.' } } : { body: {} }) }));
    const { container } = mount('/orders');
    fireEvent.click(within(await found(container, '[data-row="o1"]')).getByRole('button', { name: dz['ord.cancel'] }));
    const form = screen.getByRole('form', { name: dz['ord.cancel'] });
    fill(form, dz['f.reason'], '  Customer called to cancel  ');
    fireEvent.click(within(form).getByRole('button', { name: dz['ord.cancel'] }));
    expect(await within(form).findByText('هاد التبديل ماشي مسموح.')).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: dz['ord.cancel'] }));
    expect(await screen.findByText(dz['ord.cancelled'])).toBeInTheDocument();
    expect(api.calls.filter(c => c.path === '/admin/orders/o1/transition').map(c => c.body)).toEqual([{ to: 'cancelled', reason: 'Customer called to cancel' }, { to: 'cancelled', reason: 'Customer called to cancel' }]);
  });
  it('without the manage permission no action is offered; the details panel shows items and history', async () => {
    fakeApi(base(['orders.read'], { 'GET /admin/orders': () => ({ body: orders }), 'GET /admin/orders/o1': () => ({ body: { ...orders[0], subtotal: '1200.00', discount_total: '0', delivery_fee: '0', tax_total: '0', delivery_address: { wilaya: 'Alger', commune: 'Hydra', street: '12 rue' }, items: [{ name: 'Pizza', qty: 2, line_total: '1200.00' }], events: [{ to_status: 'accepted', actor_kind: 'merchant', reason: null, created_at: '2026-01-02T10:05:00Z' }], payment: { provider: 'cod', status: 'pending' }, parcel: { tracking_no: 'TRK-ABC' } } }) }));
    const { container } = mount('/orders');
    const r1 = await found(container, '[data-row="o1"]');
    expect(within(r1).queryByRole('button', { name: dz['ord.cancel'] })).toBeNull();
    fireEvent.click(within(r1).getByRole('button', { name: dz['common.details'] }));
    expect(await screen.findByText('Pizza')).toBeInTheDocument(); expect(screen.getByText('TRK-ABC')).toBeInTheDocument();
    expect(container.querySelector('.timeline')).toHaveTextContent(dz['ord.st.accepted']); expect(container.querySelector('.timeline')).toHaveTextContent(dz['actor.merchant']);
  });
});

describe('merchants and drivers', () => {
  it('a merchant decision sends the commission as a number, and leaves it out when empty', async () => {
    const api = fakeApi(base(['merchants.read', 'merchants.decide'], { 'GET /admin/merchants': () => ({ body: [{ id: 'm1', name: 'Atlas', status: 'pending', phone: '+213661', commission_rate: null, created_at: '2026-01-01' }, { id: 'm2', name: 'Bab', status: 'pending', phone: '+213662', commission_rate: null, created_at: '2026-01-01' }] }), 'POST /admin/merchants/m1/decision': () => ({ body: {} }), 'POST /admin/merchants/m2/decision': () => ({ body: {} }) }));
    const { container } = mount('/merchants');
    for (const [id, rate] of [['m1', '12.5'], ['m2', '']]) {
      fireEvent.click(within(await found(container, `[data-row="${id}"]`)).getByRole('button', { name: dz['f.decide'] }));
      const form = screen.getByRole('form', { name: dz['f.decide'] });
      fill(form, dz['f.decision'], 'approved'); fill(form, dz['f.reason'], '  Documents checked  '); if (rate) fill(form, dz['mer.commission_pct'], rate);
      fireEvent.click(within(form).getByRole('button', { name: dz['f.decide'] }));
      await screen.findByText(dz['f.decided']);
    }
    expect(api.calls.filter(c => c.path.endsWith('/decision')).map(c => c.body)).toEqual([{ status: 'approved', reason: 'Documents checked', commissionRate: 12.5 }, { status: 'approved', reason: 'Documents checked' }]);
    expect(container.querySelector('[data-row="m1"]')).not.toHaveTextContent(dz['mer.change_commission']);   // only approved merchants have it
  });
  it('a driver decision goes to the driver\'s user id', async () => {
    const api = fakeApi(base(['drivers.read', 'drivers.decide'], { 'GET /admin/drivers': () => ({ body: [{ user_id: 'd1', full_name: 'Yacine', phone: '+213662', vehicle_type: 'motorcycle', status: 'pending', availability: 'offline', active_deliveries: 0, last_seen_at: null }] }), 'POST /admin/drivers/d1/decision': () => ({ body: {} }) }));
    const { container } = mount('/drivers');
    const r = await found(container, '[data-row="d1"]'); expect(r).toHaveTextContent(dz['veh.motorcycle']);
    fireEvent.click(within(r).getByRole('button', { name: dz['f.decide'] }));
    const form = screen.getByRole('form', { name: dz['f.decide'] });
    fill(form, dz['f.decision'], 'rejected'); fill(form, dz['f.reason'], 'Licence expired'); fill(form, dz['drv.max_active'], '3');
    fireEvent.click(within(form).getByRole('button', { name: dz['f.decide'] }));
    await screen.findByText(dz['f.decided']);
    expect(api.calls.find(c => c.path === '/admin/drivers/d1/decision')!.body).toEqual({ status: 'rejected', reason: 'Licence expired', maxActive: 3 });
  });
});

describe('dispatch', () => {
  const board = { unassigned: [{ id: 'o1', order_no: 'ORD-1', status: 'ready', wilaya: 'Alger', created_at: '2026-01-02T10:00:00Z' }], drivers: [{ user_id: 'd1', full_name: 'Yacine', availability: 'available', active: 0 }, { user_id: 'd2', full_name: 'Amine', availability: 'available', active: 1 }],
    delayed: [{ assignment_id: 'a9', order_no: 'ORD-9', status: 'accepted', driver_id: 'd2' }], failed: [{ id: 'o7', order_no: 'ORD-7' }] };
  const routes = (extra: Record<string, any> = {}) => base(['dispatch.read', 'dispatch.manage'], { 'GET /admin/dispatch/board': () => ({ body: board }), 'GET /admin/dispatch/orders/o1/suggestions': () => ({ body: [{ driverId: 'd1', active: 0, zoneMatch: true, distanceKm: 1.234 }, { driverId: 'd2', active: 1, zoneMatch: false, distanceKm: null }] }), ...extra });
  it('automatic assignment sends no driver; choosing another driver than suggested requires a reason', async () => {
    const api = fakeApi(routes({ 'POST /admin/dispatch/orders/o1/assign': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/dispatch');
    const li = await found(container, '[data-order="o1"]');
    fireEvent.click(within(li).getByRole('button', { name: dz['dsp.assign'] }));
    expect(await within(li).findByText(dz['dsp.suggested'].replace('{name}', 'Yacine'))).toBeInTheDocument();
    const form = within(li).getByRole('form', { name: dz['dsp.assign'] });
    expect(within(form).queryByLabelText(dz['dsp.override_reason'])).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: dz['dsp.assign'] }));
    await screen.findByText(dz['dsp.assigned']);
    fireEvent.click(within(await found(container, '[data-order="o1"]')).getByRole('button', { name: dz['dsp.assign'] }));
    const form2 = await waitFor(() => within(container.querySelector('[data-order="o1"]') as HTMLElement).getByRole('form', { name: dz['dsp.assign'] }));
    await waitFor(() => expect((within(form2).getByLabelText(dz['dsp.driver']) as HTMLSelectElement).options.length).toBe(3));
    fill(form2, dz['dsp.driver'], 'd2');
    fill(form2, dz['dsp.override_reason'], 'Yacine is on a break');
    fireEvent.click(within(form2).getByRole('button', { name: dz['dsp.assign'] }));
    await waitFor(() => expect(api.calls.filter(c => c.path === '/admin/dispatch/orders/o1/assign').length).toBe(2));
    expect(api.calls.filter(c => c.path === '/admin/dispatch/orders/o1/assign').map(c => c.body)).toEqual([{}, { driverId: 'd2', reason: 'Yacine is on a break' }]);
  });
  it('a late delivery can be taken back with a reason; without the manage permission no button is shown', async () => {
    const api = fakeApi(routes({ 'POST /admin/dispatch/assignments/a9/cancel': () => ({ body: {} }) }));
    const { container } = mount('/dispatch');
    const li = await found(container, '[data-assignment="a9"]'); expect(li).toHaveTextContent(dz['asg.accepted']); expect(li).toHaveTextContent('Amine');
    fireEvent.click(within(li).getByRole('button', { name: dz['dsp.unassign'] }));
    fill(li, dz['f.reason'], 'Driver not answering');
    fireEvent.click(within(within(li).getByRole('form')).getByRole('button', { name: dz['dsp.unassign'] }));
    await screen.findByText(dz['dsp.unassigned_done']);
    expect(api.calls.find(c => c.path === '/admin/dispatch/assignments/a9/cancel')!.body).toEqual({ reason: 'Driver not answering' });
  });
  it('read-only dispatch shows the board without buttons', async () => {
    fakeApi(base(['dispatch.read'], { 'GET /admin/dispatch/board': () => ({ body: board }) }));
    const { container } = mount('/dispatch');
    await found(container, '[data-order="o1"]');
    expect(screen.queryByRole('button', { name: dz['dsp.assign'] })).toBeNull(); expect(screen.queryByRole('button', { name: dz['dsp.unassign'] })).toBeNull();
  });
});

describe('support tickets and customers', () => {
  const tickets = [{ id: 't1', ticket_no: 'TCK-1', subject: 'Broken item', category: 'damaged_goods', priority: 'normal', status: 'new', assignee_id: null, updated_at: '2026-01-02T10:00:00Z' }];
  it('taking a ticket is one click; a refund request sends a number; an internal reply is marked internal', async () => {
    const api = fakeApi(base(['support.read', 'support.work', 'support.refund.request'], {
      'GET /admin/support/tickets': () => ({ body: tickets }), 'POST /admin/support/tickets/t1/claim': () => ({ body: {} }), 'POST /admin/support/tickets/t1/refund': () => ({ status: 201, body: {} }),
      'GET /admin/support/tickets/t1': () => ({ body: { ...tickets[0], description: 'It arrived broken', requester_type: 'customer', channel: 'app', comments: [], events: [] } }), 'POST /admin/support/tickets/t1/comments': () => ({ status: 201, body: {} }),
    }));
    const { container } = mount('/support');
    const r = await found(container, '[data-row="t1"]'); expect(r).toHaveTextContent(dz['tk.cat.damaged_goods']);
    fireEvent.click(within(r).getByRole('button', { name: dz['tk.claim'] }));
    fireEvent.click(within(screen.getByRole('form', { name: dz['tk.claim'] })).getByRole('button', { name: dz['tk.claim'] }));
    await screen.findByText(dz['tk.claimed']);
    fireEvent.click(within(await found(container, '[data-row="t1"]')).getByRole('button', { name: dz['tk.refund'] }));
    const f = screen.getByRole('form', { name: dz['tk.refund'] }); fill(f, dz['tk.refund_amount'], '450.50'); fill(f, dz['f.reason'], 'Item arrived broken');
    fireEvent.click(within(f).getByRole('button', { name: dz['tk.refund'] }));
    await screen.findByText(dz['tk.refund_requested']);
    fireEvent.click(within(await found(container, '[data-row="t1"]')).getByRole('button', { name: dz['common.details'] }));
    const reply = await screen.findByRole('form', { name: dz['tk.reply'] });
    fill(reply, dz['tk.reply'], 'Checking with the merchant'); fireEvent.click(within(reply).getByLabelText(dz['tk.internal_note']));
    fireEvent.click(within(reply).getByRole('button', { name: dz['tk.send'] }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/support/tickets/t1/comments')).toBe(true));
    expect(api.calls.find(c => c.path === '/admin/support/tickets/t1/refund')!.body).toEqual({ amount: 450.5, reason: 'Item arrived broken' });
    expect(api.calls.find(c => c.path === '/admin/support/tickets/t1/comments')!.body).toEqual({ body: 'Checking with the merchant', internal: true });
    expect(api.calls.some(c => c.path === '/files?purpose=ticket_attachment&entityId=t1')).toBe(true);          // the ticket's attachments are listed
  });
  it('search and filters become server query parameters', async () => {
    const api = fakeApi(base(['support.read'], { 'GET /admin/support/tickets': () => ({ body: [] }) }));
    mount('/support'); await screen.findByText(dz['tk.empty']);
    fireEvent.change(screen.getByLabelText(dz['tk.priority']), { target: { value: 'urgent' } });
    fireEvent.change(screen.getByLabelText(dz['f.search']), { target: { value: 'TCK-9' } });
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/support/tickets?priority=urgent&q=TCK-9')).toBe(true));
    expect(screen.queryByRole('button', { name: dz['tk.claim'] })).toBeNull();
  });
  it('a follow-up is sent with an ISO time; notes are trimmed', async () => {
    const api = fakeApi(base(['crm.read', 'crm.write'], { 'GET /admin/crm/customers': () => ({ body: [{ id: 'c1', full_name: 'Lina', phone: '+213550', completed_orders: 3, total_spent: 3600, last_order_at: null, segments: ['vip'] }] }),
      'GET /admin/crm/customers/c1': () => ({ body: { id: 'c1', stats: { completed_orders: 3, total_spent: 3600 }, segments: ['vip'], orders: [], notes: [], followups: [], marketing_consent: false, status: 'active' } }),
      'POST /admin/crm/customers/c1/notes': () => ({ status: 201, body: {} }), 'POST /admin/crm/customers/c1/followups': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/customers');
    const r = await found(container, '[data-row="c1"]'); expect(r).toHaveTextContent('vip');
    fireEvent.click(within(r).getByRole('button', { name: dz['common.details'] }));
    const nf = await screen.findByRole('form', { name: dz['crm.add_note'] });
    fill(nf, dz['crm.add_note'], '  Prefers evening delivery  '); fireEvent.click(within(nf).getByRole('button'));
    const ff = screen.getByRole('form', { name: dz['crm.add_followup'] });
    fill(ff, dz['crm.due'], '2026-02-01T10:30'); fill(ff, dz['crm.followup_note'], 'Call about the refund');
    fireEvent.click(within(ff).getByRole('button'));
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/crm/customers/c1/followups')).toBe(true));
    expect(api.calls.find(c => c.path === '/admin/crm/customers/c1/notes')!.body).toEqual({ body: 'Prefers evening delivery' });
    expect(api.calls.find(c => c.path === '/admin/crm/customers/c1/followups')!.body).toEqual({ dueAt: new Date('2026-02-01T10:30').toISOString(), note: 'Call about the refund' });
  });
});
