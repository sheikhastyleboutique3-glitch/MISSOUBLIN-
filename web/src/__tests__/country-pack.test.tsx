import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { configureSession } from '../api';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = () => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={['/settings']}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const PACK = { country: 'DZ', checkedOn: '2026-12-31', reviewed: false, items: [
  { key: 'vat_standard', kind: 'setting', setting: 'orders.tax_rate_percent', value: 19, current: 0, sources: [{ title: 'CTCA art. 21', url: 'https://example.dz/tva' }], caution: 'x' },
  { key: 'holidays_fixed', kind: 'holidays', sources: [{ title: 'Loi 63-278', url: 'https://example.dz/f' }], caution: 'x', facts: { holidays: [{ md: '01-12', name: 'يناير · Yennayer' }] } },
  { key: 'snmg', kind: 'info', sources: [{ title: 'APS', url: 'https://example.dz/s' }], caution: 'x', facts: { monthly_dzd: 24000, since: '2026-01' } }] };
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
beforeEach(() => { configureSession({ key: 'msb.refresh', persistent: false }); sessionStorage.setItem('msb.refresh', 'ref-0'); });

describe('Algeria pack in settings', () => {
  it('shows proposals with sources and a warning; information items cannot be ticked; applies only the ticked ones with a reason and shows each result', async () => {
    let settings = { 'orders.tax_rate_percent': 0 };
    const api = fakeApi({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(['settings.read', 'settings.manage']) }),
      'GET /settings': () => ({ body: settings }), 'GET /settings/country-pack/dz': () => ({ body: PACK }),
      'POST /settings/country-pack/dz/apply': () => { settings = { 'orders.tax_rate_percent': 19 }; return { body: { results: [{ key: 'vat_standard', ok: true }, { key: 'holidays_fixed', ok: false, code: 'permission_denied' }] } }; } });
    const { container } = mount();
    const box = await waitFor(() => { const el = container.querySelector('[data-pack="dz"]') as HTMLDetailsElement; if (!el) throw new Error('no pack'); return el; });
    expect(api.calls.some(c => c.path === '/settings/country-pack/dz')).toBe(false);       // nothing is fetched or changed until opened
    box.open = true; fireEvent(box, new Event('toggle'));
    const vat = await waitFor(() => { const el = container.querySelector('[data-item="vat_standard"]') as HTMLElement; if (!el) throw new Error('no item'); return el; });
    expect(box).toHaveTextContent(dz['pack.warning']);
    expect(vat).toHaveTextContent('0'); expect(vat).toHaveTextContent('19'); expect(within(vat).getByRole('link', { name: 'CTCA art. 21' })).toHaveAttribute('href', 'https://example.dz/tva');
    expect(within(container.querySelector('[data-item="snmg"]') as HTMLElement).queryByRole('checkbox')).toBeNull();
    const apply = screen.getByRole('button', { name: dz['pack.apply'].replace('{n}', '0') }); expect(apply).toBeDisabled();
    fireEvent.click(within(vat).getByRole('checkbox')); fireEvent.click(within(container.querySelector('[data-item="holidays_fixed"]') as HTMLElement).getByRole('checkbox'));
    const f = screen.getByRole('form', { name: dz['pack.title'] });
    fireEvent.change(within(f).getByLabelText(dz['set.reason']), { target: { value: 'Mise en place Algérie' } }); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ items: ['vat_standard', 'holidays_fixed'], year: 2027, reason: 'Mise en place Algérie' }));
    const res = await waitFor(() => { const el = container.querySelector('[data-results]') as HTMLElement; if (!el) throw new Error('no results'); return el; });
    expect(res.querySelector('[data-result="vat_standard"]')).toHaveTextContent(dz['pack.done']);
    expect(res.querySelector('[data-result="holidays_fixed"]')).toHaveTextContent(dz['pack.err.permission_denied']);
    await waitFor(() => expect(container.querySelector('[data-key="orders.tax_rate_percent"]')).toHaveTextContent('19'));   // the settings table is reloaded
  });
});
