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
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const tab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

const data = {
  'GET /admin/inventory/warehouses': () => ({ body: [{ id: 'w1', code: 'ALG', name: 'Dépôt Alger', branch_id: 'b1' }, { id: 'w2', code: 'CEN', name: 'Central', branch_id: null }] }),
  'GET /admin/inventory/items': () => ({ body: [{ id: 'i1', sku: 'FLR', name: 'Farine', unit: 'kg', track_batches: true, track_expiry: false }] }),
  'GET /admin/inventory/reports/low-stock': () => ({ body: [{ warehouse_id: 'w1', code: 'ALG', item_id: 'i1', sku: 'FLR', name: 'Farine', qty: '3', min_qty: '10' }] }),
  'GET /admin/inventory/movements': () => ({ body: [] }),
  'GET /admin/inventory/warehouses/w1/stock': () => ({ body: [{ item_id: 'i1', sku: 'FLR', name: 'Farine', unit: 'kg', qty: '3', value: '450.00' }] }),
};

describe('stock screen', () => {
  it('is in the menu for people who can read stock, and opens on what is below its minimum', async () => {
    fakeApi(base(['inventory.read'], data));
    const r = mount('/inventory');
    expect(await within(r.container).findByRole('link', { name: new RegExp(dz['nav.inventory']) })).toBeInTheDocument();
    await waitFor(() => expect(r.container.textContent).toContain('Farine'));
    expect(within(r.container).queryByRole('tab', { name: dz['stk.receive'] })).toBeNull();               // no movement right: no receive form
    expect(within(r.container).queryByRole('tab', { name: dz['stk.adjust'] })).toBeNull();
  });
  it('receives stock with a batch, and shows a warehouse\'s stock', async () => {
    const api = fakeApi(base(['inventory.read', 'inventory.move'], { ...data, 'POST /admin/inventory/receipts': () => ({ status: 201, body: { id: 'm1' } }) }));
    mount('/inventory'); await tab(dz['stk.receive']);
    const f = await screen.findByRole('form', { name: dz['stk.receive'] });
    await waitFor(() => expect((within(f).getByLabelText(dz['stk.warehouse']) as HTMLSelectElement).options.length).toBe(3));
    fill(f, dz['stk.warehouse'], 'w1'); fill(f, dz['stk.item'], 'i1'); fill(f, dz['stk.qty'], '20'); fill(f, dz['stk.unit_cost'], '150'); fill(f, dz['stk.batch'], 'B-7');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/admin/inventory/receipts', body: { warehouseId: 'w1', itemId: 'i1', qty: 20, unitCost: 150, batchNo: 'B-7' } }));
  });
  it('an adjustment request goes for approval with its sign and reason', async () => {
    const api = fakeApi(base(['inventory.read', 'inventory.adjust.request'], { ...data, 'POST /admin/inventory/adjustments': () => ({ status: 201, body: { id: 'a1' } }) }));
    mount('/inventory'); await tab(dz['stk.adjust']);
    expect(await screen.findByText(dz['stk.adjust_note'])).toBeInTheDocument();
    const f = await screen.findByRole('form', { name: dz['stk.adjust'] });
    await waitFor(() => expect((within(f).getByLabelText(dz['stk.item']) as HTMLSelectElement).options.length).toBe(2));
    fill(f, dz['stk.warehouse'], 'w1'); fill(f, dz['stk.item'], 'i1'); fill(f, dz['stk.kind'], 'damage'); fill(f, dz['stk.delta'], '-2'); fill(f, dz['f.reason'], 'Sacs déchirés');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ warehouseId: 'w1', itemId: 'i1', kind: 'damage', qtyDelta: -2, reason: 'Sacs déchirés' }));
  });
  it('long lists have next and previous pages, asked with the X-Page header', async () => {
    let calls = 0;
    const api = fakeApi(base(['inventory.read'], { ...data, 'GET /admin/inventory/reports/low-stock': (_b: any, h: Record<string, string>) => { calls++; const p = Number(h['x-page'] ?? 1);
      return { body: [{ warehouse_id: 'w1', code: 'ALG', item_id: `i${p}`, sku: `S${p}`, name: `Item page ${p}`, qty: '1', min_qty: '5' }], headers: { 'x-has-more': p < 2 ? 'true' : 'false' } } as any; } }));
    void api; mount('/inventory');
    expect(await screen.findByText('Item page 1')).toBeInTheDocument();
    const next = await screen.findByRole('button', { name: dz['page.next'] }); expect(screen.getByRole('button', { name: dz['page.prev'] })).toBeDisabled();
    fireEvent.click(next); expect(await screen.findByText('Item page 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: dz['page.next'] })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: dz['page.prev'] })); expect(await screen.findByText('Item page 1')).toBeInTheDocument(); expect(calls).toBeGreaterThanOrEqual(3);
  });
});
