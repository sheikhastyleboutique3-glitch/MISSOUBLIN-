import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { configureMerchant, MerchantProviders, MerchantRoutes } from '../merchant/MerchantApp';
import { fakeApi, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<MerchantProviders><MemoryRouter initialEntries={[path]}><MerchantRoutes /></MemoryRouter></MerchantProviders>);
const merchant = { id: 'u5', fullName: 'Owner', phone: '+213661000001', email: 'm1@m.dz', language: 'dz', type: 'merchant' };
const signedIn = (extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: merchant }), 'GET /merchant/me': () => ({ body: { id: 'm1', name: 'Pizzeria', status: 'approved' } }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const btn = (scope: HTMLElement, name: string) => within(scope).queryByRole('button', { name });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); configureMerchant(); localStorage.setItem('msb.merchant.refresh', 'ref-0'); });

const orders = [
  { id: 'o1', order_no: 'ORD-1', status: 'pending', total: '1200', created_at: '2026-03-01T10:00:00Z' },
  { id: 'o2', order_no: 'ORD-2', status: 'preparing', total: '600', created_at: '2026-03-01T09:00:00Z' },
  { id: 'o3', order_no: 'ORD-3', status: 'completed', total: '900', created_at: '2026-02-28T09:00:00Z' },
];
const detail = (id: string) => ({ body: { id, items: [{ name: 'Pizza', qty: 2 }], notes: 'Sans oignons', delivery_address: { commune: 'Hydra', wilaya: 'Alger' }, parcel: { tracking_no: `MSB-${id.toUpperCase()}XXXXXXXX` } } });

describe('merchant app', () => {
  it('a customer account is refused; the merchant keeps its own sign-in', async () => {
    localStorage.clear();
    fakeApi({ 'POST /auth/login': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: { ...merchant, type: 'customer' } }) });
    mount('/login');
    const f = await screen.findByRole('form', { name: dz['mer.login'] });
    fill(f, dz['login.identifier'], '0557000001'); fill(f, dz['shop.password'], 'x'); fireEvent.submit(f);
    expect(await screen.findByText(dz['error.wrong_app_merchant'])).toBeInTheDocument();
    expect(localStorage.getItem('msb.merchant.refresh')).toBeNull();
  });
  it('lists active orders with their items, counts the new ones, and hides finished ones until asked', async () => {
    fakeApi(signedIn({ 'GET /merchant/orders': () => ({ body: orders }), 'GET /merchant/orders/o1': () => detail('o1'), 'GET /merchant/orders/o2': () => detail('o2'), 'GET /merchant/orders/o3': () => detail('o3') }));
    const { container } = mount('/');
    const o1 = await found(container, '[data-order="o1"]');
    expect(screen.getByText(dz['mer.waiting'].replace('{n}', '1'))).toBeInTheDocument();
    await waitFor(() => expect(o1).toHaveTextContent('Sans oignons'));
    expect(container.querySelector('[data-order="o3"]')).toBeNull();
    expect(await found(container, '[data-order="o2"] [data-label]')).toHaveTextContent('MSB-O2XXXXXXXX'); // the number the driver will type at pickup
    expect(o1.querySelector('[data-label]')).toBeNull(); // not before the order is accepted
    fireEvent.click(screen.getByLabelText(dz['mer.show_finished']));
    expect(within(await found(container, '[data-order="o3"]')).queryAllByRole('button')).toHaveLength(0);
  });
  it('each order offers only its next step; refusing needs a reason that is sent', async () => {
    const api = fakeApi(signedIn({ 'GET /merchant/orders': () => ({ body: orders }), 'GET /merchant/orders/o1': () => detail('o1'), 'GET /merchant/orders/o2': () => detail('o2'), 'POST /merchant/orders/o2/transition': () => ({ body: {} }), 'POST /merchant/orders/o1/transition': () => ({ body: {} }) }));
    const { container } = mount('/');
    const o1 = await found(container, '[data-order="o1"]'); const o2 = container.querySelector('[data-order="o2"]') as HTMLElement;
    expect(btn(o1, dz['mer.do.accepted'])).toBeInTheDocument(); expect(btn(o1, dz['mer.do.ready'])).toBeNull();
    expect(btn(o2, dz['mer.do.ready'])).toBeInTheDocument(); expect(btn(o2, dz['mer.do.rejected'])).toBeNull();
    fireEvent.click(btn(o2, dz['mer.do.ready'])!);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/merchant/orders/o2/transition', body: { to: 'ready' } }));
    fireEvent.click(btn(o1, dz['mer.do.rejected'])!);
    const f = within(o1).getByRole('form', { name: dz['mer.do.rejected'] }); fill(f, dz['f.reason'], ' Rupture de stock '); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[1]?.body).toEqual({ to: 'rejected', reason: 'Rupture de stock' }));
  });
  it('a shop not yet approved is told so', async () => {
    fakeApi(signedIn({ 'GET /merchant/me': () => ({ body: { status: 'pending' } }), 'GET /merchant/orders': () => ({ body: [] }) }));
    mount('/');
    expect(await screen.findByText(dz['mer.wait_approval'], { exact: false })).toBeInTheDocument();
  });
  it('products: a new product counts stock only when asked; price and visibility change with PATCH; options carry their full price', async () => {
    const api = fakeApi(signedIn({ 'GET /merchant/products': () => ({ body: [{ id: 'p1', name: 'Pizza', base_price: '600.00', track_stock: false, active: true, variants: [] }] }),
      'POST /merchant/products': () => ({ status: 201, body: {} }), 'PATCH /merchant/products/p1': () => ({ body: {} }), 'POST /merchant/products/p1/variants': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/products');
    const p1 = await found(container, '[data-product="p1"]');
    const f = screen.getByRole('form', { name: dz['mer.new_product'] });
    expect(within(f).queryByLabelText(dz['mer.stock_qty'])).toBeNull();
    fill(f, dz['f.name'], ' Tacos '); fill(f, dz['mer.price'], '450'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ name: 'Tacos', basePrice: 450 }));
    fireEvent.click(btn(p1, dz['mer.hide'])!);
    await waitFor(() => expect(sent(api)[1]).toMatchObject({ method: 'PATCH', body: { active: false } }));
    fireEvent.click(btn(p1, dz['common.edit'])!);
    const e = within(p1).getByRole('form', { name: dz['mer.edit_product'].replace('{name}', 'Pizza') }); fill(e, dz['mer.price'], '650'); fireEvent.submit(e);
    await waitFor(() => expect(sent(api)[2]?.body).toEqual({ basePrice: 650 }));
    fireEvent.click(btn(p1, dz['mer.add_variant'])!);
    const v = within(p1).getByRole('form', { name: dz['mer.add_variant'] }); fill(v, dz['mer.variant_name'], 'Grande'); fill(v, dz['mer.variant_price'], '900'); fireEvent.submit(v);
    await waitFor(() => expect(sent(api)[3]?.body).toEqual({ name: 'Grande', price: 900 }));
  });
  it('a shop is paused or resumed in one tap', async () => {
    const api = fakeApi(signedIn({ 'GET /merchant/branches': () => ({ body: [{ id: 'b1', name: 'Hydra', street: 'Rue 1', commune: 'Hydra', wilaya: 'Alger', accepting_orders: true }] }), 'PATCH /merchant/branches/b1/accepting': () => ({ body: {} }) }));
    const { container } = mount('/branches');
    fireEvent.click(btn(await found(container, '[data-branch="b1"]'), dz['mer.pause_orders'])!);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ accepting: false }));
  });
  it('payments show the server figures, and help requests go to the merchant endpoints', async () => {
    const api = fakeApi(signedIn({ 'GET /merchant/settlements': () => ({ body: [{ id: 's1', up_to: '2026-03-31', status: 'paid', sales: '10000', commission: '1000', refunds: '0', adjustments: '0', fees: '0', net: '9000', paid_at: '2026-04-02', payment_reference: 'VIR-77' }] }),
      'GET /merchant/tickets': () => ({ body: [] }), 'GET /merchant/orders': () => ({ body: [{ id: 'o1', order_no: 'ORD-1' }] }), 'POST /merchant/tickets': () => ({ status: 201, body: {} }) }));
    const m = mount('/money');
    const s1 = await found(m.container, '[data-settlement="s1"]'); expect(s1).toHaveTextContent('VIR-77'); expect(s1).toHaveTextContent(dz['stl.st.paid']);
    m.unmount();
    mount('/help');
    const f = await screen.findByRole('form', { name: dz['shop.help.new'] });
    fill(f, dz['tk.category'], 'payment'); fill(f, dz['tk.subject'], 'Virement'); fill(f, dz['shop.help.details'], 'Pas reçu le virement.'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/merchant/tickets', body: { category: 'payment', subject: 'Virement', description: 'Pas reçu le virement.' } }));
  });
});
