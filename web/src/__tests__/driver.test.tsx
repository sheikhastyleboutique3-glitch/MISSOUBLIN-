import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { configureDriver, DriverProviders, DriverRoutes, mapsLink } from '../driver/DriverApp';
import { fakeApi, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<DriverProviders><MemoryRouter initialEntries={[path]}><DriverRoutes /></MemoryRouter></DriverProviders>);
const driver = { id: 'd1', fullName: 'Karim L.', phone: '+213662000001', email: null, language: 'dz', type: 'driver' };
const job = (status: string, extra = {}) => ({ id: 'a1', status, driver_fee: '150.00', order_no: 'ORD-1', total: '1200.00', delivery_address: { street: 'Rue 1', commune: 'Hydra', wilaya: 'Alger' }, tracking_no: 'MSB-ABCDEFGHJK', pickup_name: 'Pizzeria', pickup_street: 'Rue 2', pickup_commune: 'Kouba', pickup_wilaya: 'Alger', ...extra });
const signedIn = (jobs: any[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: driver }),
  'GET /driver/me': () => ({ body: { status: 'approved', availability: 'available' } }), 'GET /driver/assignments': () => ({ body: jobs }), 'GET /driver/cash': () => ({ body: { unsettled: '0.00', deliveries: 0 } }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const btn = (scope: HTMLElement, name: string) => within(scope).queryByRole('button', { name });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const noGps = () => vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: (_ok: any, fail: any) => fail({ code: 1 }) } });
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); configureDriver(); localStorage.setItem('msb.driver.refresh', 'ref-0'); noGps(); });

describe('driver app', () => {
  it('a merchant account is refused', async () => {
    localStorage.clear();
    fakeApi({ 'POST /auth/login': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: { ...driver, type: 'merchant' } }) });
    mount('/login');
    const f = await screen.findByRole('form', { name: dz['drv2.login'] });
    fill(f, dz['shop.phone'], '0662000001'); fill(f, dz['shop.password'], 'x'); fireEvent.submit(f);
    expect(await screen.findByText(dz['error.wrong_app_driver'])).toBeInTheDocument();
  });
  it('going offline and online; an unapproved driver is told to wait and has no switch', async () => {
    const api = fakeApi(signedIn([], { 'PATCH /driver/availability': () => ({ body: {} }) }));
    let m = mount('/');
    fireEvent.click(await screen.findByRole('button', { name: dz['drv2.go_offline'] }));
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ availability: 'offline' }));
    m.unmount();
    fakeApi(signedIn([], { 'GET /driver/me': () => ({ body: { status: 'pending', availability: 'offline' } }) }));
    m = mount('/');
    expect(await screen.findByText(dz['drv2.wait_approval'], { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: dz['drv2.go_online'] })).toBeNull();
  });
  it('an assigned delivery is accepted or declined with a reason', async () => {
    const api = fakeApi(signedIn([job('assigned')], { 'POST /driver/assignments/a1/accept': () => ({ body: {} }), 'POST /driver/assignments/a1/decline': () => ({ body: {} }) }));
    const { container } = mount('/');
    const card = await found(container, '[data-job="a1"]');
    expect(card).toHaveTextContent('Kouba'); expect(card).toHaveTextContent('Hydra');
    expect(card.querySelector('[data-map="drop"]')!.getAttribute('href')).toContain(encodeURIComponent('Rue 1, Hydra, Alger')); expect(card.querySelector('[data-map="pickup"]')).not.toBeNull();
    expect(within(card).queryByRole('form', { name: dz['drv2.pickup'] })).toBeNull();
    fireEvent.click(btn(card, dz['drv2.decline'])!);
    const f = within(card).getByRole('form', { name: dz['drv2.decline'] }); fill(f, dz['f.reason'], 'Moto en panne'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/driver/assignments/a1/decline', body: { reason: 'Moto en panne' } }));
  });
  it('pickup needs the number typed from the parcel: it is never filled in or shown for the driver', async () => {
    const api = fakeApi(signedIn([job('accepted')], { 'POST /driver/assignments/a1/pickup': () => ({ body: {} }) }));
    const { container } = mount('/');
    const card = await found(container, '[data-job="a1"]');
    expect(card).not.toHaveTextContent('MSB-ABCDEFGHJK');
    expect(btn(card, dz['drv2.accept'])).toBeNull(); // already accepted
    const f = within(card).getByRole('form', { name: dz['drv2.pickup'] });
    expect((within(f).getByLabelText(dz['drv2.parcel_no']) as HTMLInputElement).value).toBe('');
    fill(f, dz['drv2.parcel_no'], ' msb-abcdefghjk '); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ trackingNo: 'msb-abcdefghjk' })); // no position: the driver refused it, and nothing is blocked
  });
  it('delivery sends the customer code and the position when allowed, and shows the cash collected from the server', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: (ok: any) => ok({ coords: { latitude: 36.75, longitude: 3.05 } }) } });
    const api = fakeApi(signedIn([job('picked_up')], { 'POST /driver/assignments/a1/deliver': () => ({ body: { status: 'delivered', cashCollected: '1200.00' } }) }));
    const { container } = mount('/');
    const card = await found(container, '[data-job="a1"]');
    const f = within(card).getByRole('form', { name: dz['drv2.deliver'] }); fill(f, dz['drv2.code'], '3137'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ code: '3137', lat: 36.75, lng: 3.05 }));
    expect(await screen.findByText(dz['drv2.collect_done'].split('{amount}')[0].trim(), { exact: false })).toBeInTheDocument();
  });
  it('a failed delivery needs a reason; cash held is reminded on the work screen', async () => {
    const api = fakeApi(signedIn([job('picked_up')], { 'GET /driver/cash': () => ({ body: { unsettled: '2400.00', deliveries: 2 } }), 'POST /driver/assignments/a1/fail': () => ({ body: {} }) }));
    const { container } = mount('/');
    const card = await found(container, '[data-job="a1"]');
    expect(await screen.findByText(dz['drv2.cash_held'].split('{amount}')[0].trim(), { exact: false })).toBeInTheDocument();
    fireEvent.click(btn(card, dz['drv2.fail'])!);
    const f = within(card).getByRole('form', { name: dz['drv2.fail'] }); fill(f, dz['f.reason'], 'Client absent'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/driver/assignments/a1/fail', body: { reason: 'Client absent' } }));
  });
  it('money shows cash held and earnings as the server counts them; help goes to the driver endpoints', async () => {
    const api = fakeApi(signedIn([], { 'GET /driver/cash': () => ({ body: { unsettled: '1200.00', deliveries: 1 } }),
      'GET /driver/earnings': () => ({ body: { pending: { deliveries: 3, fees: '450.00', bonuses: '0.00', deductions: '0.00', net: '450.00' }, settlements: [{ id: 's1', up_to: '2026-03-31', status: 'paid', net: '900.00' }] } }),
      'GET /driver/tickets': () => ({ body: [] }), 'POST /driver/tickets': () => ({ status: 201, body: {} }) }));
    const m = mount('/money');
    expect(await found(m.container, '[data-pending]')).toHaveTextContent('450'); expect(m.container.querySelector('[data-cash]')).toHaveTextContent('1');
    expect(m.container.querySelector('[data-settlement="s1"]')).toHaveTextContent(dz['stl.st.paid']);
    m.unmount();
    mount('/help');
    const f = await screen.findByRole('form', { name: dz['shop.help.new'] });
    expect(within(f).queryByLabelText(dz['shop.help.order'])).toBeNull();
    fill(f, dz['tk.category'], 'payment'); fill(f, dz['tk.subject'], 'Règlement'); fill(f, dz['shop.help.details'], 'Montant différent.'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/driver/tickets', body: { category: 'payment', subject: 'Règlement', description: 'Montant différent.' } }));
  });
});

describe('directions', () => {
  it('uses the exact position when known, the written address otherwise, and nothing for an empty address', () => {
    expect(mapsLink({ lat: '36.75', lng: '3.05', text: ['x'] })).toBe('https://www.google.com/maps/dir/?api=1&destination=36.75,3.05');
    expect(mapsLink({ lat: null, lng: null, text: ['Rue 1', 'Hydra', 'Alger'] })).toBe('https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent('Rue 1, Hydra, Alger, Algérie'));
    expect(mapsLink({ lat: '999', lng: '3', text: ['Rue 1'] })).toContain(encodeURIComponent('Rue 1'));         // an impossible position is not used
    expect(mapsLink({ text: ['', null, undefined] })).toBeNull();
  });
});
