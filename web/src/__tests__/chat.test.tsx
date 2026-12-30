import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { configureShop, ShopProviders, ShopRoutes } from '../shop/ShopApp';
import { configureDriver, DriverProviders, DriverRoutes } from '../driver/DriverApp';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { mergeMessages } from '../components/Chat';
import { configureSession } from '../api';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const customer = { id: 'c1', fullName: 'Karim', phone: '+213557000001', email: null, language: 'dz', type: 'customer' };
const shop = (extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: customer }), 'GET /shop/tickets': () => ({ body: [] }), 'GET /shop/orders': () => ({ body: [] }), ...extra });
const mountShop = () => render(<ShopProviders><MemoryRouter initialEntries={['/help']}><ShopRoutes /></MemoryRouter></ShopProviders>);
const mountAdmin = () => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={['/chat']}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const admin = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), ...extra });
const msg = (id: number, sender_type: string, body: string, extra = {}) => ({ id, sender_type, body, created_at: '2026-01-02T10:00:00Z', ...extra });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const box = () => screen.findByRole('region', { name: dz['chat.title'] });
const log = () => screen.findByRole('log', { name: dz['chat.messages'] });

describe('merging polled messages', () => {
  it('keeps order and never shows a message twice', () => {
    const a = [msg(1, 'bot', 'hi'), msg(2, 'requester', 'x')] as any;
    expect(mergeMessages(a, [msg(2, 'requester', 'x'), msg(3, 'agent', 'y')] as any).map(m => m.id)).toEqual([1, 2, 3]);
    expect(mergeMessages([], [msg(5, 'bot', 'b'), msg(4, 'bot', 'a')] as any).map(m => m.id)).toEqual([4, 5]);
  });
});

describe('customer chat', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); configureShop(); localStorage.setItem('msb.shop.refresh', 'ref-0'); });

  it('starts only when asked, talks to the assistant, then asks for a person; seen marks follow the server', async () => {
    let status = 'bot'; let server = [msg(1, 'bot', 'Salam! Kifach n3awnek?')];
    const api = fakeApi(shop({
      'POST /shop/chat': () => ({ status: 201, body: { id: 'k1', status } }),
      'GET /shop/chat/k1/messages': () => ({ body: { messages: server, agentReadUpTo: status === 'with_agent' ? 2 : 0, status } }),
      'POST /shop/chat/k1/messages': (b: any) => { const out = [msg(2, 'requester', b.body), msg(3, 'bot', 'Commande ORD-1: en route')]; server = [...server, ...out]; return { status: 201, body: out }; },
      'POST /shop/chat/k1/human': () => { status = 'waiting_agent'; return { body: { status } }; },
    }));
    mountShop();
    const b = await box();
    expect(sent(api)).toEqual([]); // opening Help does not create a conversation
    fireEvent.click(within(b).getByRole('button', { name: dz['chat.start'] }));
    expect(await within(await log()).findByText('Salam! Kifach n3awnek?')).toBeInTheDocument();
    expect(localStorage.getItem('msb.chat.shop')).toBe('k1');
    const f = screen.getByRole('form', { name: dz['chat.send_form'] });
    fireEvent.change(within(f).getByLabelText(dz['chat.write']), { target: { value: '  win rah talabi  ' } }); fireEvent.submit(f);
    await waitFor(() => expect(sent(api).find(c => c.path === '/shop/chat/k1/messages')?.body).toEqual({ body: 'win rah talabi' }));
    const l = await log();
    expect(await within(l).findByText('Commande ORD-1: en route')).toBeInTheDocument();
    expect(within(l).getAllByText('win rah talabi')).toHaveLength(1); // the reply and the next poll return the same message
    fireEvent.click(screen.getByRole('button', { name: dz['chat.human'] }));
    await waitFor(() => expect(sent(api).some(c => c.path === '/shop/chat/k1/human')).toBe(true));
    expect(await screen.findByText(dz['chat.st.waiting_agent'])).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: dz['chat.human'] })).toBeNull();
    status = 'with_agent';
    fireEvent.submit(screen.getByRole('form', { name: dz['chat.send_form'] }), {}); // a submit with an empty box sends nothing
    expect(sent(api).filter(c => c.path === '/shop/chat/k1/messages')).toHaveLength(1);
  });

  it('comes back to the remembered conversation; when the agent closes it, the customer rates it once', async () => {
    localStorage.setItem('msb.chat.shop', 'k2');
    const api = fakeApi(shop({
      'GET /shop/chat/k2/messages': () => ({ body: { messages: [msg(7, 'requester', 'merci'), msg(8, 'system', 'Tsakret')], agentReadUpTo: 7, status: 'closed' } }),
      'POST /shop/chat/k2/rating': () => ({ status: 409, body: { code: 'already_rated', message: 'x' } }),
    }));
    mountShop();
    const l = await log();
    expect(await within(l).findByText('merci')).toBeInTheDocument();
    expect(within(l).getByText(dz['chat.seen'], { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: dz['chat.send_form'] })).toBeNull(); // closed: no more messages
    const f = await screen.findByRole('form', { name: dz['chat.rate'] });
    fireEvent.change(within(f).getByLabelText(dz['shop.rating']), { target: { value: '4' } }); fireEvent.submit(f);
    await waitFor(() => expect(sent(api).find(c => c.path === '/shop/chat/k2/rating')?.body).toEqual({ rating: 4 }));
    expect(await screen.findByText(dz['chat.thanks'])).toBeInTheDocument(); // already rated elsewhere is not an error
    fireEvent.click(screen.getByRole('button', { name: dz['chat.new'] }));
    expect(localStorage.getItem('msb.chat.shop')).toBeNull();
    expect(await screen.findByRole('button', { name: dz['chat.start'] })).toBeInTheDocument();
  });

  it('a remembered conversation that is not this account\'s is forgotten', async () => {
    localStorage.setItem('msb.chat.shop', 'other');
    fakeApi(shop({ 'GET /shop/chat/other/messages': () => ({ status: 404, body: { code: 'conversation_not_found', message: 'x' } }) }));
    mountShop();
    expect(await screen.findByRole('button', { name: dz['chat.start'] })).toBeInTheDocument();
    expect(localStorage.getItem('msb.chat.shop')).toBeNull();
  });
});

describe('driver chat goes to dispatch', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); configureDriver(); localStorage.setItem('msb.driver.refresh', 'ref-0'); });
  it('uses the driver routes and has no assistant button', async () => {
    const api = fakeApi({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: { ...customer, type: 'driver' } }), 'GET /driver/tickets': () => ({ body: [] }),
      'POST /driver/chat': () => ({ status: 201, body: { id: 'd1', status: 'waiting_agent' } }),
      'GET /driver/chat/d1/messages': () => ({ body: { messages: [msg(1, 'system', 'Wselna')], agentReadUpTo: 0, status: 'waiting_agent' } }) });
    render(<DriverProviders><MemoryRouter initialEntries={['/help']}><DriverRoutes /></MemoryRouter></DriverProviders>);
    expect(await screen.findByText(dz['chat.intro.driver'])).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: dz['chat.start'] }));
    expect(await screen.findByText('Wselna')).toBeInTheDocument();
    expect(sent(api)[0].path).toBe('/driver/chat');
    expect(screen.queryByRole('button', { name: dz['chat.human'] })).toBeNull();
  });
});

describe('back-office chat console', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); configureSession({ key: 'msb.refresh', persistent: false }); sessionStorage.setItem('msb.refresh', 'ref-0'); });
  const row = (id: string, extra = {}) => ({ id, queue: 'support', status: 'waiting_agent', priority: 'normal', requester_type: 'customer', assignee_id: null, unread: 2, last_message: 'win rah talabi', ...extra });

  it('is in the menu for support or dispatch only', async () => {
    fakeApi(admin(['orders.read'], { 'GET /admin/orders': () => ({ body: [] }) }));
    mountAdmin();
    expect(await screen.findByText(dz['common.forbidden'])).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: new RegExp(dz['nav.chat']) })).toBeNull();
  });

  it('an agent claims, replies, adds an internal note, opens a ticket and closes; nothing they may not do is offered', async () => {
    let state: any = { status: 'waiting_agent', assigneeId: null, priority: 'normal', ticketId: null };
    let server = [msg(1, 'requester', 'win rah talabi')];
    const api = fakeApi(admin(['support.read', 'support.work'], {
      'GET /admin/chat/queue': () => ({ body: [row('k1', { status: state.status, assignee_id: state.assigneeId })] }),
      'GET /admin/chat/k1/messages': () => ({ body: { messages: server, requesterReadUpTo: server.length, ...state } }),
      'POST /admin/chat/k1/claim': () => { state = { ...state, status: 'with_agent', assigneeId: 'u1' }; return { body: {} }; },
      'POST /admin/chat/k1/messages': (b: any) => { server = [...server, msg(server.length + 1, 'agent', b.body, { internal: !!b.internal })]; return { status: 201, body: {} }; },
      'POST /admin/chat/k1/ticket': () => { state = { ...state, ticketId: 't1' }; return { status: 201, body: { ticketId: 't1', ticketNo: 'TCK-00000009' } }; },
      'POST /admin/chat/k1/close': () => { state = { ...state, status: 'closed' }; return { body: {} }; },
    }));
    const { container } = mountAdmin();
    const item = await waitFor(() => { const el = container.querySelector('[data-conv="k1"] button') as HTMLElement; if (!el) throw new Error('no row'); return el; });
    expect(item).toHaveTextContent(dz['chat.unread'].replace('{n}', '2'));
    fireEvent.click(item);
    const view = await screen.findByRole('region', { name: dz['chat.conversation'] });
    expect(await within(view).findByText('win rah talabi', { selector: '.chat-body' })).toBeInTheDocument();
    expect(within(view).queryByRole('form', { name: dz['chat.send_form'] })).toBeNull(); // claim first
    expect(within(view).queryByRole('button', { name: dz['chat.transfer'] })).toBeNull(); // no assign permission
    fireEvent.click(within(view).getByRole('button', { name: dz['chat.claim'] }));
    const f = await within(view).findByRole('form', { name: dz['chat.send_form'] });
    fireEvent.change(within(f).getByLabelText(dz['chat.write']), { target: { value: 'Rani nchouf' } }); fireEvent.submit(f);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/chat/k1/messages')?.body).toEqual({ body: 'Rani nchouf' }));
    await within(view).findByText('Rani nchouf');
    fireEvent.change(within(f).getByLabelText(dz['chat.write']), { target: { value: 'client pressé' } }); fireEvent.click(within(f).getByLabelText(dz['chat.internal'])); fireEvent.submit(f);
    await waitFor(() => expect(sent(api).filter(c => c.path === '/admin/chat/k1/messages')[1]?.body).toEqual({ body: 'client pressé', internal: true }));
    expect(await within(view).findByText(dz['chat.internal_note'])).toBeInTheDocument();
    fireEvent.click(within(view).getByRole('button', { name: dz['chat.to_ticket'] }));
    const tf = within(view).getByRole('form', { name: dz['chat.to_ticket'] });
    fireEvent.change(within(tf).getByLabelText(dz['tk.category']), { target: { value: 'delivery_delay' } }); fireEvent.submit(tf);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/chat/k1/ticket')?.body).toEqual({ category: 'delivery_delay' }));
    expect(await within(view).findByText(dz['chat.ticket_no'].replace('{no}', 'TCK-00000009'))).toBeInTheDocument();
    await waitFor(() => expect(within(view).queryByRole('button', { name: dz['chat.to_ticket'] })).toBeNull()); // one ticket per chat
    fireEvent.click(within(view).getByRole('button', { name: dz['chat.close'] }));
    const cf = within(view).getByRole('form', { name: dz['chat.close'] });
    fireEvent.change(within(cf).getByLabelText(dz['chat.outcome']), { target: { value: 'ticket_created' } }); fireEvent.submit(cf);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/chat/k1/close')?.body).toEqual({ outcome: 'ticket_created' }));
    expect(await within(view).findByText(dz['chat.closed_ok'])).toBeInTheDocument();
    expect(within(view).queryByRole('form', { name: dz['chat.send_form'] })).toBeNull();
  });

  it('an escalated conversation can be taken only by a supervisor; transfer needs the assign permission', async () => {
    const urgent = row('k3', { priority: 'urgent' });
    const routes = { 'GET /admin/chat/queue': () => ({ body: [urgent] }), 'GET /admin/chat/k3/messages': () => ({ body: { messages: [msg(1, 'requester', 'aidez-moi')], requesterReadUpTo: 0, status: 'waiting_agent', assigneeId: null, priority: 'urgent', ticketId: null } }),
      'GET /staff/directory': () => ({ body: [{ id: 'u7', full_name: 'Nadia' }] }), 'POST /admin/chat/k3/transfer': () => ({ body: {} }) };
    fakeApi(admin(['support.read', 'support.work'], routes));
    let m = mountAdmin();
    fireEvent.click(await waitFor(() => { const el = m.container.querySelector('[data-conv="k3"] button') as HTMLElement; if (!el) throw new Error('no row'); return el; }));
    let view = await screen.findByRole('region', { name: dz['chat.conversation'] });
    expect(await within(view).findByText(dz['chat.supervisor_only'])).toBeInTheDocument();
    expect(within(view).queryByRole('button', { name: dz['chat.claim'] })).toBeNull();
    m.unmount();
    const api = fakeApi(admin(['support.read', 'support.work', 'support.assign', 'support.supervise'], routes));
    m = mountAdmin();
    fireEvent.click(await waitFor(() => { const el = m.container.querySelector('[data-conv="k3"] button') as HTMLElement; if (!el) throw new Error('no row'); return el; }));
    view = await screen.findByRole('region', { name: dz['chat.conversation'] });
    expect(await within(view).findByRole('button', { name: dz['chat.claim'] })).toBeInTheDocument();
    fireEvent.click(within(view).getByRole('button', { name: dz['chat.transfer'] }));
    const f = within(view).getByRole('form', { name: dz['chat.transfer'] });
    await within(f).findByRole('option', { name: 'Nadia' });
    fireEvent.change(within(f).getByLabelText(dz['it.assignee']), { target: { value: 'u7' } }); fireEvent.change(within(f).getByLabelText(dz['f.reason']), { target: { value: 'Spécialiste remboursement' } }); fireEvent.submit(f);
    await waitFor(() => expect(sent(api).find(c => c.path === '/admin/chat/k3/transfer')?.body).toEqual({ assigneeId: 'u7', reason: 'Spécialiste remboursement' }));
  });
});
