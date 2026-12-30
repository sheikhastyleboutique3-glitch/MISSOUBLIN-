import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { configureShop, ShopProviders, ShopRoutes } from '../shop/ShopApp';
import { fakeApi, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<ShopProviders><MemoryRouter initialEntries={[path]}><ShopRoutes /></MemoryRouter></ShopProviders>);
const customer = { id: 'c1', fullName: 'Karim', phone: '+213557000001', email: null, language: 'dz', type: 'customer' };
const signedIn = (extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: customer }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const sent = (api: { calls: { method: string; path: string; body: any; headers: Record<string, string> }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); configureShop(); localStorage.setItem('msb.shop.refresh', 'ref-0'); });

const cart = { merchantId: 'm1', items: [{ id: 'i1', qty: 2, product_id: 'p1', product_name: 'Pizza', product_active: true, variant_id: null, unit_price: '600.00' }], subtotal: '1200.00' };

describe('customer app: account', () => {
  it('keeps its own sign-in in localStorage, separate from the back office', async () => {
    localStorage.clear(); sessionStorage.setItem('msb.refresh', 'staff-token');
    const api = fakeApi({ 'POST /auth/login': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: customer }), 'GET /shop/categories': () => ({ body: [] }), 'GET /shop/merchants': () => ({ body: [] }) });
    mount('/login');
    const f = await screen.findByRole('form', { name: dz['shop.login.title'] });
    fill(f, dz['shop.phone'], ' 0557000001 '); fill(f, dz['shop.password'], 'secret-pass'); fireEvent.submit(f);
    await screen.findByText(dz['shop.no_merchants']);
    expect(localStorage.getItem('msb.shop.refresh')).toBe('1');   // a marker only: the token is in an httpOnly cookie
    expect(JSON.stringify(localStorage)).not.toContain(tokens.refreshToken); expect(sessionStorage.getItem('msb.refresh')).toBe('staff-token');
    expect(sent(api)[0].body).toEqual({ identifier: '0557000001', password: 'secret-pass' });
  });
  it('a staff account is refused and pointed to its own app', async () => {
    localStorage.clear();
    fakeApi({ 'POST /auth/login': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: { ...customer, type: 'staff' } }) });
    mount('/login');
    const f = await screen.findByRole('form', { name: dz['shop.login.title'] });
    fill(f, dz['shop.phone'], 'boss@co.dz'); fill(f, dz['shop.password'], 'x'); fireEvent.submit(f);
    expect(await screen.findByText(dz['error.wrong_app_customer'])).toBeInTheDocument();
    expect(localStorage.getItem('msb.shop.refresh')).toBeNull();
  });
  it('registration sends the chosen language, then the phone check, then back to sign-in', async () => {
    localStorage.clear();
    const api = fakeApi({ 'POST /shop/register': () => ({ status: 201, body: {} }), 'POST /shop/phone/verify': () => ({ body: {} }) });
    mount('/register');
    const f = await screen.findByRole('form', { name: dz['shop.register.title'] });
    fill(f, dz['shop.full_name'], 'Karim B.'); fill(f, dz['shop.phone'], '0557000009'); fill(f, dz['shop.password'], 'long-password-1'); fireEvent.submit(f);
    const v = await screen.findByRole('form', { name: dz['shop.verify.title'] });
    expect((within(v).getByLabelText(dz['shop.phone']) as HTMLInputElement).value).toBe('0557000009');
    fill(v, dz['shop.verify.code'], '123456'); fireEvent.submit(v);
    expect(await screen.findByText(dz['shop.verify.done'])).toBeInTheDocument();
    expect(sent(api).map(c => c.body)).toEqual([{ phone: '0557000009', fullName: 'Karim B.', password: 'long-password-1', language: 'dz' }, { phone: '0557000009', code: '123456' }]);
  });
});

describe('customer app: shopping', () => {
  it('shops show "no reviews yet" instead of 0 stars and say when they are not taking orders; categories filter on the server', async () => {
    const api = fakeApi(signedIn({ 'GET /shop/categories': () => ({ body: [{ code: 'restaurants', names: { dz: 'ماكلة', fr: 'Restaurants' } }] }),
      'GET /shop/merchants': () => ({ body: [{ id: 'm1', name: 'Pizzeria Atlas', category_code: 'restaurants', category_names: { dz: 'ماكلة' }, avg_rating: null, review_count: 0, branches: [{ wilaya: 'Alger', accepting: false }] }] }) }));
    const { container } = mount('/');
    const m1 = await found(container, '[data-merchant="m1"]');
    expect(m1).toHaveTextContent(dz['shop.no_reviews']); expect(m1).toHaveTextContent(dz['shop.closed_now']); expect(m1).toHaveTextContent('ماكلة');
    fireEvent.click(await screen.findByRole('button', { name: 'ماكلة' }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/shop/merchants?category=restaurants')).toBe(true));
  });
  it('adding a product increases what is already in the cart instead of replacing it', async () => {
    const api = fakeApi(signedIn({ 'GET /shop/merchants/m1/products': () => ({ body: [{ id: 'p1', name: 'Pizza', base_price: '600.00', available: true, variants: [] }, { id: 'p2', name: 'Soda', base_price: '100.00', available: false, variants: [] }] }),
      'GET /shop/cart': () => ({ body: cart }), 'PUT /shop/cart/items': () => ({ body: cart }) }));
    const { container } = mount('/m/m1');
    const p1 = await found(container, '[data-product="p1"]');
    expect(within(container.querySelector('[data-product="p2"]') as HTMLElement).queryByRole('button')).toBeNull();
    fireEvent.click(within(p1).getByRole('button', { name: dz['shop.add'] }));
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ productId: 'p1', qty: 3 }));
    expect(await screen.findByText(dz['shop.added'].replace('{name}', 'Pizza'), { exact: false })).toBeInTheDocument();
  });
  it('the cart changes quantities one at a time and sends 0 to remove', async () => {
    const one = { ...cart, items: [{ ...cart.items[0], qty: 1 }] };
    const api = fakeApi(signedIn({ 'GET /shop/cart': () => ({ body: one }), 'PUT /shop/cart/items': (b: any) => ({ body: b.qty === 0 ? { merchantId: null, items: [], subtotal: '0.00' } : one }) }));
    const { container } = mount('/cart');
    const row = await found(container, '[data-item="i1"]');
    fireEvent.click(within(row).getByRole('button', { name: dz['shop.less'].replace('{name}', 'Pizza') }));
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ productId: 'p1', qty: 0 }));
    expect(await screen.findByText(dz['shop.cart_empty'], { exact: false })).toBeInTheDocument();
  });
  it('checkout: the coupon is checked by the server, the order carries it with one idempotency key, and goes to the order page', async () => {
    const keys: string[] = [];
    const api = fakeApi(signedIn({ 'GET /shop/cart': () => ({ body: cart }), 'GET /shop/addresses': () => ({ body: [{ id: 'a1', label: 'Dar', street: 'Rue 1', commune: 'Hydra', wilaya: 'Alger', is_default: true }] }),
      'POST /shop/coupons/check': () => ({ body: { subtotal: '1200.00', discount: '120.00', subtotalAfterDiscount: '1080.00' } }),
      'POST /shop/orders': (_b: any, h: Record<string, string>) => { keys.push(h['idempotency-key']); return keys.length === 1 ? { status: 503, body: { code: 'unavailable', message: 'Réessayez.' } } : { status: 201, body: { id: 'o1' } }; },
      'GET /shop/orders/o1': () => ({ body: { id: 'o1', order_no: 'ORD-1', status: 'pending', items: [], events: [], delivery_code: '3137' } }) }));
    mount('/checkout');
    fireEvent.change(await screen.findByLabelText(dz['shop.coupon_code']), { target: { value: ' RAMADAN ' } });
    fireEvent.click(screen.getByRole('button', { name: dz['shop.coupon_check'] }));
    expect(await screen.findByText(dz['shop.coupon_ok'].split('{amount}')[0].trim(), { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: dz['shop.place_order'] }));
    expect(await screen.findByText('Réessayez.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: dz['shop.place_order'] }));
    expect(await screen.findByText(dz['shop.order_placed'])).toBeInTheDocument();
    expect(keys).toHaveLength(2); expect(keys[0]).toBeTruthy(); expect(keys[1]).toBe(keys[0]); // a retry is the same order, never a second one
    expect(sent(api).find(c => c.path === '/shop/orders')?.body).toEqual({ addressId: 'a1', paymentMethod: 'cod', couponCode: 'RAMADAN' });
  });
  it('a customer without an address must add one before ordering', async () => {
    let addresses: any[] = [];
    const api = fakeApi(signedIn({ 'GET /shop/cart': () => ({ body: cart }), 'GET /shop/addresses': () => ({ body: addresses }), 'POST /shop/addresses': (b: any) => { addresses = [{ id: 'a9', ...b }]; return { status: 201, body: { id: 'a9' } }; } }));
    mount('/checkout');
    expect(await screen.findByText(dz['shop.no_address'])).toBeInTheDocument();
    expect((screen.getByRole('button', { name: dz['shop.place_order'] }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: dz['shop.address_new'] }));
    const f = screen.getByRole('form', { name: dz['shop.address_new'] });
    fill(f, dz['shop.address_label'], 'Dar'); fill(f, dz['shop.wilaya'], 'Oran'); fill(f, dz['shop.commune'], 'Bir El Djir'); fill(f, dz['shop.street'], 'Cité 200'); fireEvent.submit(f);
    await waitFor(() => expect((screen.getByRole('button', { name: dz['shop.place_order'] }) as HTMLButtonElement).disabled).toBe(false));
    expect(sent(api)[0].body).toEqual({ label: 'Dar', wilaya: 'Oran', commune: 'Bir El Djir', street: 'Cité 200' });
  });
});

describe('customer app: after ordering', () => {
  const order = (status: string, extra = {}) => ({ id: 'o1', order_no: 'ORD-1', status, subtotal: '1200', discount_total: '0', delivery_fee: '200', tax_total: '0', total: '1400', items: [{ name: 'Pizza', qty: 2, line_total: '1200' }], events: [{ to_status: 'pending', created_at: '2026-03-01T10:00:00Z' }], delivery_code: '3137', ...extra });
  it('a pending order can be cancelled; the delivery code is shown while the order is on its way', async () => {
    const api = fakeApi(signedIn({ 'GET /shop/orders/o1': () => ({ body: order('pending') }), 'POST /shop/orders/o1/transition': () => ({ body: {} }) }));
    const { container } = mount('/orders/o1');
    expect(await found(container, '[data-code]')).toHaveTextContent('3137');
    fireEvent.submit(screen.getByRole('form', { name: dz['shop.cancel_order'] }));
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ to: 'cancelled' }));
  });
  it('an accepted order cannot be cancelled from the app; a completed one can be rated once', async () => {
    fakeApi(signedIn({ 'GET /shop/orders/o1': () => ({ body: order('accepted') }) }));
    let m = mount('/orders/o1');
    await screen.findByText('ORD-1'); expect(screen.queryByRole('form', { name: dz['shop.cancel_order'] })).toBeNull(); expect(screen.queryByRole('form', { name: dz['shop.review'] })).toBeNull(); // rating comes after completion
    m.unmount();
    const api = fakeApi(signedIn({ 'GET /shop/orders/o1': () => ({ body: order('completed') }), 'POST /shop/orders/o1/review': () => ({ status: 201, body: {} }) }));
    m = mount('/orders/o1');
    const f = await screen.findByRole('form', { name: dz['shop.review'] });
    expect(m.container.querySelector('[data-code]')).toBeNull(); // no code once delivered
    fill(f, dz['shop.rating'], '4'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ rating: 4 }));
  });
  it('public tracking needs no sign-in and shows only the parcel status', async () => {
    localStorage.clear();
    fakeApi({ 'GET /track/MSB-123': () => ({ body: { trackingNo: 'MSB-123', status: 'picked_up', events: [{ status: 'created', created_at: '2026-03-01T10:00:00Z' }, { status: 'picked_up', created_at: '2026-03-01T11:00:00Z' }] } }) });
    const { container } = mount('/track/MSB-123');
    const box = await found(container, '[data-tracking]');
    await waitFor(() => expect(box).toHaveTextContent(dz['shop.trk.picked_up']));
    expect(box).toHaveTextContent(dz['shop.trk.created']);
  });
  it('a support request can be linked to an order coming from the order page', async () => {
    const api = fakeApi(signedIn({ 'GET /shop/tickets': () => ({ body: [] }), 'GET /shop/orders': () => ({ body: [{ id: 'o1', order_no: 'ORD-1' }] }), 'POST /shop/tickets': () => ({ status: 201, body: {} }) }));
    mount('/help?order=o1');
    const f = await screen.findByRole('form', { name: dz['shop.help.new'] });
    await waitFor(() => expect((within(f).getByLabelText(dz['shop.help.order']) as HTMLSelectElement).value).toBe('o1'));
    expect((within(f).getByLabelText(dz['tk.category']) as HTMLSelectElement).value).toBe('order_problem');
    fill(f, dz['tk.subject'], 'Pizza froide'); fill(f, dz['shop.help.details'], 'Arrivée froide après une heure.'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ category: 'order_problem', subject: 'Pizza froide', description: 'Arrivée froide après une heure.', orderId: 'o1' }));
  });
  it('the account shows the current marketing choice from the server and turns points into a voucher', async () => {
    const api = fakeApi(signedIn({ 'GET /shop/addresses': () => ({ body: [] }), 'GET /shop/me': () => ({ body: { marketing_consent: true } }),
      'GET /shop/loyalty': () => ({ body: { enabled: true, balance: 250, history: [{ kind: 'earn', points: 250, created_at: '2026-03-01T10:00:00Z' }] } }),
      'POST /shop/loyalty/redeem': () => ({ body: { code: 'LOY-AB12', value: '250.00' } }) }));
    const { container } = mount('/account');
    await waitFor(() => expect((screen.getByLabelText(dz['shop.marketing']) as HTMLInputElement).checked).toBe(true));
    expect(await found(container, '[data-points]')).toHaveTextContent('250');
    const f = screen.getByRole('form', { name: dz['shop.redeem'] }); fill(f, dz['shop.redeem_points'], '200'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ points: 200 }));
    expect(await screen.findByText(/LOY-AB12/)).toBeInTheDocument();
  });
});
