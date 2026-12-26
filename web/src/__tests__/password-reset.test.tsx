import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { configureShop, ShopProviders, ShopRoutes } from '../shop/ShopApp';
import { tokenFromHash } from '../components/PasswordReset';
import { fakeApi, profile, tokens } from './fake-api';
import { configureSession } from '../api';
import dz from '../i18n/dz.json';

const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.location.hash = ''; configureSession({ key: 'msb.refresh', persistent: false }); }); // the back-office default

describe('password reset', () => {
  it('reads the token from the fragment only', () => {
    expect(tokenFromHash('#token=abc_DEF-123')).toBe('abc_DEF-123'); expect(tokenFromHash('')).toBe(''); expect(tokenFromHash('#x=1')).toBe('');
  });
  it('customer: phone, then code and new password typed twice; a mismatch is caught before sending', async () => {
    configureShop();
    const api = fakeApi({ 'POST /auth/password/forgot': () => ({ body: { ok: true } }), 'POST /auth/password/reset': () => ({ body: { ok: true } }) });
    render(<ShopProviders><MemoryRouter initialEntries={['/login']}><ShopRoutes /></MemoryRouter></ShopProviders>);
    fireEvent.click(await screen.findByRole('link', { name: dz['pwr.link'] }));
    const a = await screen.findByRole('form', { name: dz['pwr.title'] }); fill(a, dz['shop.phone'], ' 0557111222 '); fireEvent.submit(a);
    const b = await screen.findByRole('form', { name: dz['pwr.new'] });
    expect((within(b).getByLabelText(dz['pwr.password']) as HTMLInputElement).minLength).toBe(8);
    fill(b, dz['shop.verify.code'], '123456'); fill(b, dz['pwr.password'], 'new-pass-1'); fill(b, dz['pwr.password2'], 'new-pass-2'); fireEvent.submit(b);
    expect(await screen.findByText(dz['pwr.mismatch'])).toBeInTheDocument(); expect(sent(api)).toHaveLength(1);
    fill(b, dz['pwr.password2'], 'new-pass-1'); fireEvent.submit(b);
    expect(await screen.findByText(dz['pwr.done'])).toBeInTheDocument();
    expect(sent(api).map(c => c.body)).toEqual([{ phone: '0557111222' }, { phone: '0557111222', code: '123456', password: 'new-pass-1' }]);
  });
  it('staff: the reset page uses the token from the link and then clears it from the address', async () => {
    window.location.hash = '#token=tok-123456789012345678901';
    const api = fakeApi({ 'POST /auth/password/reset-link': () => ({ body: { ok: true } }) });
    render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={['/reset']}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
    const f = await screen.findByRole('form', { name: dz['pwr.new'] });
    fill(f, dz['pwr.password'], 'a-very-long-pass-1'); fill(f, dz['pwr.password2'], 'a-very-long-pass-1'); fireEvent.submit(f);
    expect(await screen.findByText(dz['pwr.done'])).toBeInTheDocument();
    expect(sent(api)[0].body).toEqual({ token: 'tok-123456789012345678901', password: 'a-very-long-pass-1' });
    expect(window.location.hash).toBe('');
  });
  it('staff: without a token the page says to ask the administrator', async () => {
    fakeApi({});
    render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={['/reset']}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
    expect(await screen.findByText(dz['pwr.no_token'])).toBeInTheDocument();
  });
  it('an administrator issues a link with a reason and sees it once; nobody can issue one for themselves', async () => {
    sessionStorage.setItem('msb.refresh', 'ref-0');
    const api = fakeApi({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(['identity.users.read', 'identity.mfa.reset']) }), 'GET /roles': () => ({ body: [] }), 'GET /branches': () => ({ body: [] }),
      'GET /users': () => ({ body: [{ id: 'u1', full_name: 'Me', email: 'me@co.dz', status: 'active', roles: [] }, { id: 'u2', full_name: 'Amina', email: 'a@co.dz', status: 'active', roles: [] }, { id: 'u3', full_name: 'Gone', email: 'g@co.dz', status: 'suspended', roles: [] }] }),
      'POST /users/u2/password-reset-link': () => ({ status: 201, body: { token: 'TOKEN-XYZ', expiresAt: '2026-01-02T00:00:00Z' } }) });
    const { container } = render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={['/users']}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
    const row = await waitFor(() => { const r = container.querySelector('[data-id="u2"]') as HTMLElement; if (!r) throw new Error('no row'); return r; });
    expect(within(container.querySelector('[data-id="u1"]') as HTMLElement).queryByRole('button', { name: dz['pwr.issue'] })).toBeNull();
    expect(within(container.querySelector('[data-id="u3"]') as HTMLElement).queryByRole('button', { name: dz['pwr.issue'] })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: dz['pwr.issue'] }));
    const f = within(row).getByRole('form', { name: dz['pwr.issue'] }); fill(f, dz['set.reason'], 'Forgot it, checked ID'); fireEvent.submit(f);
    await waitFor(() => expect((within(row).getByLabelText(dz['pwr.the_link']) as HTMLInputElement).value).toMatch(/\/reset#token=TOKEN-XYZ$/));
    expect(sent(api)[0].body).toEqual({ reason: 'Forgot it, checked ID' });
  });
});
