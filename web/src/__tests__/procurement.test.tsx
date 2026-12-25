import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import { outstanding, prBody, toInvoice } from '../pages/procurement';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const base = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const btn = (scope: HTMLElement, name: string) => within(scope).queryByRole('button', { name });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const tab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

const suppliers = [{ id: 's1', name: 'Sarl Atlas', status: 'approved' }, { id: 's2', name: 'Eurl Nouveau', status: 'pending' }];
const common = { 'GET /admin/procurement/suppliers': () => ({ body: suppliers }), 'GET /admin/procurement/requests': () => ({ body: [] }), 'GET /admin/procurement/orders': () => ({ body: [] }), 'GET /admin/procurement/receipts': () => ({ body: [] }), 'GET /admin/procurement/invoices': () => ({ body: [] }),
  'GET /admin/finance/accounts/postable': () => ({ body: [{ id: 'x1', code: '606', name: 'Fournitures', type: 'expense' }] }) };

describe('pure helpers', () => {
  it('prBody trims, sends numbers, and leaves the expense account out when none is chosen', () => {
    expect(prBody({ justification: ' Rupture de cartons ', neededBy: '' }, [{ description: ' Cartons ', qty: '10', estUnitPrice: '45,5', expenseAccountId: '' }, { description: 'Ruban', qty: '2.5', estUnitPrice: '100', expenseAccountId: 'x1' }]))
      .toEqual({ justification: 'Rupture de cartons', lines: [{ description: 'Cartons', qty: 10, estUnitPrice: 45.5 }, { description: 'Ruban', qty: 2.5, estUnitPrice: 100, expenseAccountId: 'x1' }] });
  });
  it('what is still to receive and still to invoice never goes below zero and keeps 3 decimals', () => {
    expect(outstanding({ qty: '10', received_qty: '6.5', rejected_qty: '1.25' })).toBe(2.25);
    expect(outstanding({ qty: '10', received_qty: '10', rejected_qty: '1' })).toBe(0);
    expect(toInvoice({ received_qty: '6.5', invoiced_qty: '0.2' })).toBe(6.3); expect(toInvoice({ received_qty: '1', invoiced_qty: '2' })).toBe(0);
  });
});

describe('requests and orders', () => {
  it('a requester can send only their own drafts for approval', async () => {
    fakeApi(base(['procurement.read', 'procurement.pr.create'], { ...common, 'GET /admin/procurement/requests': () => ({ body: [{ id: 'p1', pr_no: 'PR-1', requester_id: 'u1', status: 'draft', total: '455' }, { id: 'p2', pr_no: 'PR-2', requester_id: 'u7', status: 'draft', total: '10' }, { id: 'p3', pr_no: 'PR-3', requester_id: 'u1', status: 'approved', total: '10' }] }) }));
    const { container } = mount('/procurement');
    const p1 = await found(container, '[data-row="p1"]');
    expect(btn(p1, dz['pr.submit'])).toBeInTheDocument();
    expect(btn(container.querySelector('[data-row="p2"]') as HTMLElement, dz['pr.submit'])).toBeNull();
    expect(btn(container.querySelector('[data-row="p3"]') as HTMLElement, dz['pr.submit'])).toBeNull();
  });
  it('a new request is sent with its lines and expense account', async () => {
    const api = fakeApi(base(['procurement.read', 'procurement.pr.create'], { ...common, 'POST /admin/procurement/requests': () => ({ status: 201, body: { id: 'p9' } }) }));
    mount('/procurement');
    const f = await screen.findByRole('form', { name: dz['pr.new'] });
    await waitFor(() => expect(within(f).getByLabelText(`${dz['pr.expense_account']} 1`)).toBeInTheDocument());
    fill(f, dz['pr.justification'], 'Stock de cartons épuisé'); fill(f, `${dz['pr.description']} 1`, 'Cartons'); fill(f, `${dz['pr.qty']} 1`, '20'); fill(f, `${dz['pr.est_price']} 1`, '45'); fill(f, `${dz['pr.expense_account']} 1`, 'x1');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ justification: 'Stock de cartons épuisé', lines: [{ description: 'Cartons', qty: 20, estUnitPrice: 45, expenseAccountId: 'x1' }] }));
  });
  it('an order starts from an approved request, offers approved suppliers only, and leaves out lines set to 0', async () => {
    const api = fakeApi(base(['procurement.read', 'procurement.po.manage'], { ...common,
      'GET /admin/procurement/requests?status=approved': () => ({ body: [{ id: 'p3', pr_no: 'PR-3', total: '500' }] }),
      'GET /admin/procurement/requests/p3': () => ({ body: { id: 'p3', lines: [{ id: 'l1', description: 'Cartons', qty: '10', est_unit_price: '45' }, { id: 'l2', description: 'Ruban', qty: '2', est_unit_price: '25' }] } }),
      'POST /admin/procurement/orders': () => ({ status: 201, body: { id: 'o1' } }) }));
    mount('/procurement'); await tab(dz['po.title']);
    const f = await screen.findByRole('form', { name: dz['po.new'] });
    await waitFor(() => expect((within(f).getByLabelText(dz['po.from_request']) as HTMLSelectElement).options.length).toBe(2));
    expect([...(within(f).getByLabelText(dz['po.supplier']) as HTMLSelectElement).options].map(o => o.value)).toEqual(['', 's1']);
    fill(f, dz['po.from_request'], 'p3');
    await waitFor(() => expect(within(f).getByLabelText(`${dz['pr.qty']} 2`)).toBeInTheDocument());
    fill(f, dz['po.supplier'], 's1'); fill(f, `${dz['po.unit_price']} 1`, '44'); fill(f, `${dz['pr.qty']} 2`, '0');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ prId: 'p3', supplierId: 's1', lines: [{ prLineId: 'l1', qty: 10, unitPrice: 44 }] }));
  });
});

describe('receiving and invoices', () => {
  const po = { id: 'o1', lines: [{ id: 'ol1', description: 'Cartons', qty: '10', unit_price: '44', received_qty: '4', rejected_qty: '1', invoiced_qty: '0' }, { id: 'ol2', description: 'Ruban', qty: '2', unit_price: '25', received_qty: '2', rejected_qty: '0', invoiced_qty: '2' }] };
  it('a receipt lists only what is still to come, needs a warehouse, and sends only the lines counted', async () => {
    const api = fakeApi(base(['procurement.read', 'procurement.receive', 'inventory.read'], { ...common, 'GET /admin/inventory/warehouses': () => ({ body: [{ id: 'w1', code: 'ALG', name: 'Dépôt Alger' }] }),
      'GET /admin/procurement/orders?status=issued': () => ({ body: [] }), 'GET /admin/procurement/orders?status=partially_received': () => ({ body: [{ id: 'o1', po_no: 'PO-1' }] }), 'GET /admin/procurement/orders/o1': () => ({ body: po }), 'POST /admin/procurement/receipts': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/procurement'); await tab(dz['grn.title']);
    const f = await screen.findByRole('form', { name: dz['grn.new'] });
    await waitFor(() => expect((within(f).getByLabelText(dz['grn.order']) as HTMLSelectElement).options.length).toBe(2));
    fill(f, dz['grn.order'], 'o1');
    await waitFor(() => expect(within(f).getByLabelText(`${dz['grn.accepted']} 1`)).toBeInTheDocument());
    expect(within(f).queryByLabelText(`${dz['grn.accepted']} 2`)).toBeNull(); // the ribbon is fully received
    expect(container.querySelector('[data-line="0"]')).toHaveTextContent('5');
    fill(f, dz['grn.warehouse'], 'w1'); fireEvent.submit(f);
    expect(await within(f).findByText(dz['error.nothing_received'])).toBeInTheDocument(); expect(sent(api)).toHaveLength(0);
    fill(f, `${dz['grn.accepted']} 1`, '4'); fill(f, `${dz['grn.rejected']} 1`, '1'); fill(f, `${dz['grn.batch']} 1`, ' L-77 ');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ poId: 'o1', warehouseId: 'w1', lines: [{ poLineId: 'ol1', qtyAccepted: 4, qtyRejected: 1, batchNo: 'L-77' }] }));
  });
  it('an invoice starts from received-not-invoiced at the order price; a possible duplicate asks for confirmation before resending', async () => {
    let n = 0;
    const api = fakeApi(base(['procurement.read', 'procurement.invoice.record'], { ...common, 'GET /admin/procurement/orders?status=partially_received': () => ({ body: [{ id: 'o1', po_no: 'PO-1' }] }), 'GET /admin/procurement/orders?status=received': () => ({ body: [] }), 'GET /admin/procurement/orders/o1': () => ({ body: po }),
      'POST /admin/procurement/invoices': () => (++n === 1 ? { status: 409, body: { code: 'possible_duplicate_invoice', message: 'Facture semblable déjà saisie.' } } : { status: 201, body: { id: 'i1', status: 'on_hold' } }) }));
    mount('/procurement'); await tab(dz['inv.title']);
    const f = await screen.findByRole('form', { name: dz['inv.new'] });
    await waitFor(() => expect((within(f).getByLabelText(dz['grn.order']) as HTMLSelectElement).options.length).toBe(2));
    fill(f, dz['grn.order'], 'o1');
    await waitFor(() => expect((within(f).getByLabelText(`${dz['po.unit_price']} 1`) as HTMLInputElement).value).toBe('44'));
    expect((within(f).getByLabelText(`${dz['pr.qty']} 1`) as HTMLInputElement).value).toBe('4');
    expect(within(f).queryByLabelText(`${dz['pr.qty']} 2`)).toBeNull();
    fill(f, dz['inv.no'], ' FA-2026/12 '); fill(f, dz['inv.tax'], '334.4');
    expect(within(f).queryByLabelText(dz['inv.confirm_not_duplicate'])).toBeNull();
    fireEvent.submit(f);
    expect(await within(f).findByText('Facture semblable déjà saisie.')).toBeInTheDocument();
    fireEvent.click(within(f).getByLabelText(dz['inv.confirm_not_duplicate'])); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[1]?.body).toMatchObject({ poId: 'o1', invoiceNo: 'FA-2026/12', tax: 334.4, confirmNotDuplicate: true, lines: [{ poLineId: 'ol1', qty: 4, unitPrice: 44 }] }));
    expect(sent(api)[0].body.confirmNotDuplicate).toBeUndefined();
    expect(await within(f).findByText(dz['inv.created_on_hold'])).toBeInTheDocument();
  });
  it('a price exception is offered only when the hold can be overridden; payment only once approved', async () => {
    fakeApi(base(['procurement.read', 'procurement.invoice.record', 'procurement.pay', 'treasury.read'], { ...common, 'GET /admin/finance/registers': () => ({ body: [] }), 'GET /admin/finance/banks': () => ({ body: [{ id: 'b1', name: 'BNA', account_id: 'a1' }] }),
      'GET /admin/procurement/invoices': () => ({ body: [
        { id: 'i1', supplier_id: 's1', invoice_no: 'FA-1', status: 'on_hold', total: '100', hold_reasons: [{ code: 'price_variance', detail: 'x' }] },
        { id: 'i2', supplier_id: 's1', invoice_no: 'FA-2', status: 'on_hold', total: '100', hold_reasons: [{ code: 'quantity_exceeds_received', detail: 'y' }] },
        { id: 'i3', supplier_id: 's1', invoice_no: 'FA-3', status: 'approved', total: '100', hold_reasons: [] }] }) }));
    const { container } = mount('/procurement'); await tab(dz['inv.title']);
    const i1 = await found(container, '[data-row="i1"]'); expect(i1).toHaveTextContent('Sarl Atlas');
    expect(btn(i1, dz['inv.exception'])).toBeInTheDocument(); expect(btn(i1, dz['stl.pay'])).toBeNull();
    expect(btn(container.querySelector('[data-row="i2"]') as HTMLElement, dz['inv.exception'])).toBeNull();
    const i3 = container.querySelector('[data-row="i3"]') as HTMLElement; expect(btn(i3, dz['inv.void'])).toBeNull();
    fireEvent.click(btn(i3, dz['stl.pay'])!);
    await waitFor(() => expect([...(within(screen.getByRole('form', { name: dz['stl.pay'] })).getByLabelText(dz['pm.source']) as HTMLSelectElement).options].map(o => o.value)).toEqual(['', 'a1']));
  });
});

describe('suppliers and reports', () => {
  it('only a supplier approver can decide; a manager adds a document', async () => {
    const api = fakeApi(base(['procurement.read', 'procurement.supplier.manage'], { ...common, 'GET /admin/procurement/suppliers/s2': () => ({ body: { id: 's2', name: 'Eurl Nouveau', bank_account: '••••1234', documents: [] } }), 'POST /admin/procurement/suppliers/s2/documents': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/procurement'); await tab(dz['sup.title']);
    const s2 = await found(container, '[data-row="s2"]');
    expect(btn(s2, dz['f.decide'])).toBeNull();
    fireEvent.click(btn(s2, dz['common.details'])!);
    const f = await screen.findByRole('form', { name: dz['sup.add_document'] });
    fill(f, dz['sup.doc_kind'], 'tax'); fill(f, dz['sup.doc_ref'], 'AF-2026-01'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ kind: 'tax', reference: 'AF-2026-01' }));
  });
  it('supplier performance says "cannot be measured" instead of showing 0%', async () => {
    fakeApi(base(['procurement.read'], { ...common, 'GET /admin/procurement/reports/ap-aging': () => ({ body: { buckets: { not_due: '0', d1_30: '0', d31_60: '0', d61_90: '0', over_90: '0' }, total: '0', invoices: [] } }), 'GET /admin/procurement/reports/supplier-balances': () => ({ body: [] }),
      'GET /admin/procurement/reports/supplier-performance': () => ({ body: [{ supplier_id: 's1', name: 'Sarl Atlas', orders: 2, measured_orders: 0, on_time_orders: 0, accepted_qty: '9', rejected_qty: '1', price_variance: '0' }] }) }));
    const { container } = mount('/procurement'); await tab(dz['rep.title']);
    const row = await found(container, '[data-perf="s1"]');
    expect(row).toHaveTextContent(dz['rep.not_measurable']); expect(row).toHaveTextContent('10%');
  });
});
