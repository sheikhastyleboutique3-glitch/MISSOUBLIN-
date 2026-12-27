import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { Files } from '../components/Files';
import { configureDriver, DriverProviders, DriverRoutes } from '../driver/DriverApp';
import { configureShop, ShopProviders, ShopRoutes } from '../shop/ShopApp';
import { fakeApi, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const sent = (api: { calls: { method: string; path: string; body: any; headers: Record<string, string> }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const rows = [{ id: 'f1', label: 'Permis', filename: 'permis.pdf', mime: 'application/pdf', size_bytes: 2048, created_at: '2026-03-01T10:00:00Z' }, { id: 'f2', label: 'Ancien', filename: 'old.png', mime: 'image/png', size_bytes: 10, created_at: '2026-01-01T10:00:00Z', retired_at: '2026-02-01', retire_reason: 'Expiré' }];
const mount = (canUpload: boolean) => render(<I18nProvider><Files purpose="driver_document" entityId="d1" canUpload={canUpload} /></I18nProvider>);
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

describe('files', () => {
  it('lists files; retired ones cannot be opened; readers have no upload form', async () => {
    fakeApi({ 'GET /files': () => ({ body: rows }) });
    const { container } = mount(false);
    const f1 = await waitFor(() => { const e = container.querySelector('[data-file="f1"]') as HTMLElement; if (!e) throw new Error('no'); return e; });
    expect(within(f1).getByRole('button', { name: dz['files.download'] })).toBeInTheDocument();
    const f2 = container.querySelector('[data-file="f2"]') as HTMLElement; expect(f2).toHaveTextContent('Expiré'); expect(within(f2).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('form', { name: dz['files.add'] })).toBeNull(); expect(within(f1).queryByRole('button', { name: dz['files.retire'] })).toBeNull();
  });
  it('uploads the file itself as the body with its label and name in the address', async () => {
    const api = fakeApi({ 'GET /files': () => ({ body: [] }), 'POST /files': () => ({ status: 201, body: {} }) });
    mount(true);
    const f = await screen.findByRole('form', { name: dz['files.add'] });
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'permis.pdf', { type: 'application/pdf' });
    fireEvent.change(within(f).getByLabelText(dz['files.label']), { target: { value: ' Permis ' } });
    fireEvent.change(within(f).getByLabelText(dz['files.file']), { target: { files: [file] } });
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    const c = sent(api)[0];
    expect(c.path).toBe('/files?purpose=driver_document&entityId=d1&label=Permis&name=permis.pdf');
    expect(c.headers['content-type']).toBe('application/octet-stream'); expect(c.body).toBeInstanceOf(Blob);
    expect(await screen.findByText(dz['files.uploaded'])).toBeInTheDocument();
  });
  it('a file over 5 MB is refused before anything is sent', async () => {
    const api = fakeApi({ 'GET /files': () => ({ body: [] }) });
    mount(true);
    const f = await screen.findByRole('form', { name: dz['files.add'] });
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' });
    fireEvent.change(within(f).getByLabelText(dz['files.label']), { target: { value: 'Gros' } });
    fireEvent.change(within(f).getByLabelText(dz['files.file']), { target: { files: [big] } });
    fireEvent.submit(f);
    expect(await screen.findByText(dz['error.file_too_large'])).toBeInTheDocument(); expect(sent(api)).toHaveLength(0);
  });
  it('a PDF is fetched with the token and saved under its name; retiring needs a reason', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    const api = fakeApi({ 'GET /files': () => ({ body: [rows[0]] }), 'GET /files/f1/content': () => ({ raw: '%PDF-', type: 'application/pdf' } as any), 'POST /files/f1/retire': () => ({ body: {} }) });
    const { container } = mount(true);
    const f1 = await waitFor(() => { const e = container.querySelector('[data-file="f1"]') as HTMLElement; if (!e) throw new Error('no'); return e; });
    fireEvent.click(within(f1).getByRole('button', { name: dz['files.download'] }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    fireEvent.click(within(f1).getByRole('button', { name: dz['files.retire'] }));
    const form = within(f1).getByRole('form', { name: dz['files.retire'] }); fireEvent.change(within(form).getByLabelText(dz['f.reason']), { target: { value: 'Expiré' } }); fireEvent.submit(form);
    await waitFor(() => expect(sent(api)[0]).toMatchObject({ path: '/files/f1/retire', body: { reason: 'Expiré' } }));
    click.mockRestore();
  });
  it('the driver sends documents for their own account from the app', async () => {
    configureDriver(); localStorage.setItem('msb.driver.refresh', 'ref-0');
    const api = fakeApi({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: { id: 'd9', fullName: 'K', type: 'driver', language: 'dz' } }), 'GET /files': () => ({ body: [] }) });
    render(<DriverProviders><MemoryRouter initialEntries={['/documents']}><DriverRoutes /></MemoryRouter></DriverProviders>);
    await screen.findByRole('form', { name: dz['files.add'] });
    await waitFor(() => expect(api.calls.some(c => c.path === '/files?purpose=driver_document&entityId=d9')).toBe(true));   // the list loads after the form appears
  });
  it('the shop shows a product picture from the public address', async () => {
    configureShop(); localStorage.setItem('msb.shop.refresh', 'ref-0');
    fakeApi({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: { id: 'c1', fullName: 'K', type: 'customer', language: 'dz' } }),
      'GET /shop/merchants/m1/products': () => ({ body: [{ id: 'p1', name: 'Pizza', base_price: '600', available: true, variants: [], image_id: 'img-1' }, { id: 'p2', name: 'Soda', base_price: '100', available: true, variants: [], image_id: null }] }) });
    const { container } = render(<ShopProviders><MemoryRouter initialEntries={['/m/m1']}><ShopRoutes /></MemoryRouter></ShopProviders>);
    const img = await waitFor(() => { const e = container.querySelector('[data-product="p1"] img') as HTMLImageElement; if (!e) throw new Error('no'); return e; });
    expect(img.getAttribute('src')).toBe('/v1/public/images/img-1'); expect(container.querySelector('[data-product="p2"] img')).toBeNull();
  });
});
