import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { configureSession } from '../api';
import { summarize } from '../components/Trend';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = () => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={['/']}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const DASH = { period: { from: '2026-01-01', to: '2026-01-03', timezone: 'Africa/Algiers', previous: { from: '2025-12-29', to: '2025-12-31' } }, generatedAt: '2026-01-03T10:00:00Z', sections: [
  { key: 'commerce', title: 'Orders', metrics: [{ key: 'orders_placed', label: 'Orders placed', value: 5, unit: 'count', definition: 'x', previous: 0, change: null }],
    lists: { top_merchants: [], by_wilaya: [{ wilaya: 'Oran', orders: 3, completed: 2, gmv: '1500.00' }, { wilaya: '?', orders: 2, completed: 0, gmv: '0.00' }] } }] };
const TREND = { period: DASH.period, days: ['2026-01-01', '2026-01-02', '2026-01-03'], series: { orders_placed: [1, 0, 4], gmv_completed: ['500.00', '0.00', '1000.00'] } };
const base = (extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(['bi.read', 'orders.read']) }), 'GET /admin/bi/dashboard': () => ({ body: DASH }), 'GET /admin/bi/trend': () => ({ body: TREND }), ...extra });
beforeEach(() => { configureSession({ key: 'msb.refresh', persistent: false }); sessionStorage.setItem('msb.refresh', 'ref-0'); });

describe('summary of a series', () => {
  it('total, highest value and its first day', () => {
    expect(summarize(['a', 'b', 'c'], [1, 4, 4])).toEqual({ max: 4, at: 'b', total: 9 });
    expect(summarize(['a', 'b'], ['0.10', '0.20'])).toEqual({ max: 0.2, at: 'b', total: 0.3 });
    expect(summarize(['a'], [0])).toEqual({ max: 0, at: null, total: 0 });
  });
});

describe('dashboard day by day', () => {
  it('draws one bar per day from the server values, switches figure, and lists every value', async () => {
    fakeApi(base());
    const { container } = mount();
    const fig = await screen.findByRole('img');
    const bars = container.querySelectorAll('rect.trend-bar'); expect(bars).toHaveLength(3);
    expect(Number(bars[1].getAttribute('height'))).toBe(0);                                   // a quiet day is a zero bar, not a gap
    expect(Number(bars[2].getAttribute('height'))).toBeGreaterThan(Number(bars[0].getAttribute('height')));
    expect(fig.getAttribute('aria-label')).toContain(dz['bi.m.orders_placed']); expect(fig.getAttribute('aria-label')).toContain('2026-01-03');
    const sel = screen.getByLabelText(dz['dash.trend_series']);
    fireEvent.change(sel, { target: { value: 'gmv_completed' } });
    await waitFor(() => expect(screen.getByRole('img').getAttribute('aria-label')).toContain(dz['bi.m.gmv_completed']));
    const table = container.querySelector('details table')!;
    expect(within(table as HTMLElement).getAllByRole('row')).toHaveLength(4);
    expect(table).toHaveTextContent(new Intl.NumberFormat('ar-DZ-u-nu-latn', { minimumFractionDigits: 2 }).format(1000));
  });
  it('a period with nothing says so instead of drawing an empty chart', async () => {
    fakeApi(base({ 'GET /admin/bi/trend': () => ({ body: { ...TREND, series: { orders_placed: [0, 0, 0] } } }) }));
    mount();
    expect(await screen.findByText(dz['dash.trend_empty'])).toBeInTheDocument(); expect(screen.queryByRole('img')).toBeNull();
  });
  it('orders by wilaya, with a missing wilaya named as such', async () => {
    fakeApi(base()); const { container } = mount();
    const tb = await waitFor(() => { const el = container.querySelector('[data-list="by_wilaya"]') as HTMLElement; if (!el) throw new Error('no table'); return el; });
    expect(tb).toHaveTextContent('Oran'); expect(tb).toHaveTextContent(dz['dash.wilaya_unknown']); expect(tb).not.toHaveTextContent('?');
  });
  it('downloads ask the server for the same period, with the sign-in token', async () => {
    const api = fakeApi(base({ 'GET /admin/bi/dashboard.csv': () => ({ raw: 'section\r\n', type: 'text/csv' } as any), 'GET /admin/bi/trend.csv': () => ({ raw: 'date\r\n', type: 'text/csv' } as any) }));
    const create = vi.fn(() => 'blob:x'); vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    mount(); await screen.findByRole('img');
    fireEvent.change(screen.getByLabelText(dz['dash.from']), { target: { value: '2026-01-01' } }); fireEvent.change(screen.getByLabelText(dz['dash.to']), { target: { value: '2026-01-03' } });
    fireEvent.click(screen.getByRole('button', { name: dz['dash.apply'] }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/bi/trend?from=2026-01-01&to=2026-01-03')).toBe(true));   // the chart follows the period
    fireEvent.click(screen.getByRole('button', { name: dz['dash.download_csv'] }));
    await waitFor(() => expect(api.calls.find(c => c.path.startsWith('/admin/bi/dashboard.csv'))?.path).toBe('/admin/bi/dashboard.csv?from=2026-01-01&to=2026-01-03'));
    fireEvent.click(screen.getByRole('button', { name: dz['dash.download_daily'] }));
    await waitFor(() => expect(api.calls.find(c => c.path.startsWith('/admin/bi/trend.csv'))?.headers.authorization).toBe('Bearer acc-1'));
    expect(create).toHaveBeenCalledTimes(2);
  });
});
