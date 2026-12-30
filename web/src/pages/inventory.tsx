import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Loading, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { enumOf, Opt, opts, ResourceConfig, ResourcePage, useFormat } from '../components/Resource';

const raw = (value: string, l: string): Opt => ({ value, l, raw: true });
const MOVE_KIND = ['receipt', 'return', 'issue', 'transfer_out', 'transfer_in', 'damage', 'missing', 'correction', 'count_adjust'];
const ADJ_KIND = ['damage', 'missing', 'correction'];
const num = (v: any) => (v === '' || v === undefined || v === null ? undefined : Number(v));
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));

/** Stock on hand in one warehouse, by item. */
function WarehouseStock({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { api<any[]>('GET', `/admin/inventory/warehouses/${id}/stock`).then(setRows).catch(setErr); }, [id]);
  if (err) return <ErrorBox error={err} />; if (!rows) return <Loading />;
  if (!rows.length) return <p className="muted">{t('stk.no_stock')}</p>;
  return <table className="table"><thead><tr><th>{t('stk.sku')}</th><th>{t('stk.item')}</th><th>{t('stk.qty')}</th><th>{t('stk.value')}</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.item_id} data-stock={r.item_id}><td dir="ltr">{r.sku}</td><td>{r.name}</td><td>{fmt(r.qty, 'number')} {r.unit}</td><td>{fmt(r.value, 'money')}</td></tr>)}</tbody></table>;
}

export function inventoryConfigs(wh: Opt[], items: Opt[]) {
  const whField = (name = 'warehouseId', label = 'stk.warehouse') => ({ name, label, type: 'select' as const, required: true, options: wh });
  const itemField = { name: 'itemId', label: 'stk.item', type: 'select' as const, required: true, options: items };
  const qty = { name: 'qty', label: 'stk.qty', type: 'number' as const, required: true, min: 0.001 };
  const reason = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 3, maxLength: 300 };
  const itemsC: ResourceConfig = {
    title: 'stk.items', path: '/admin/inventory/items', rowKey: 'id', empty: 'stk.no_items', embedded: true, search: { name: 'q', label: 'stk.search' },
    columns: [{ key: 'sku', label: 'stk.sku', ltr: true }, { key: 'name', label: 'stk.item' }, { key: 'unit', label: 'stk.unit' }, { key: 'barcode', label: 'stk.barcode', ltr: true }, { key: 'track_batches', label: 'stk.track_batches', fmt: 'bool' }, { key: 'track_expiry', label: 'stk.track_expiry', fmt: 'bool' }],
    create: { label: 'stk.new_item', perm: ['inventory.manage'], path: '/admin/inventory/items', done: 'stk.saved',
      fields: [{ name: 'sku', label: 'stk.sku', type: 'text', required: true, maxLength: 40, ltr: true }, { name: 'name', label: 'stk.item', type: 'text', required: true, minLength: 2, maxLength: 150 },
        { name: 'unit', label: 'stk.unit', type: 'text', maxLength: 20 }, { name: 'barcode', label: 'stk.barcode', type: 'text', maxLength: 60, ltr: true },
        { name: 'trackBatches', label: 'stk.track_batches', type: 'checkbox' }, { name: 'trackExpiry', label: 'stk.track_expiry', type: 'checkbox' }],
      body: v => clean({ sku: v.sku, name: v.name, unit: v.unit, barcode: v.barcode, trackBatches: !!v.trackBatches, trackExpiry: !!v.trackExpiry }) },
    actions: [{ key: 'levels', label: 'stk.set_levels', perm: ['inventory.manage'], method: 'PUT', path: r => `/admin/inventory/items/${r.id}/levels`, done: 'stk.saved',
      fields: [whField(), { name: 'min', label: 'stk.min', type: 'number', required: true, min: 0 }, { name: 'max', label: 'stk.max', type: 'number', min: 0 }],
      body: v => clean({ warehouseId: v.warehouseId, min: num(v.min), max: num(v.max) }) }],
  };
  const whC: ResourceConfig = {
    title: 'stk.warehouses', path: '/admin/inventory/warehouses', rowKey: 'id', empty: 'stk.no_warehouses', embedded: true,
    columns: [{ key: 'code', label: 'stk.code', ltr: true }, { key: 'name', label: 'f.name' }, { key: 'branch_id', label: 'stk.scope', get: r => (r.branch_id ? 'branch' : 'central'), fmt: enumOf('stk.scope.', ['branch', 'central']) }],
    create: { label: 'stk.new_warehouse', perm: ['inventory.manage'], path: '/admin/inventory/warehouses', done: 'stk.saved',
      fields: [{ name: 'code', label: 'stk.code', type: 'text', required: true, minLength: 2, maxLength: 30, ltr: true }, { name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 120 }] },
    detail: row => <WarehouseStock id={row.id} />,
  };
  const moveC: ResourceConfig = {
    title: 'stk.movements', path: '/admin/inventory/movements', rowKey: 'id', empty: 'stk.no_movements', embedded: true,
    columns: [{ key: 'created_at', label: 'stk.date', fmt: 'datetime' }, { key: 'kind', label: 'stk.kind', fmt: enumOf('stk.mk.', MOVE_KIND) }, { key: 'item_id', label: 'stk.item', get: r => items.find(i => i.value === r.item_id)?.l ?? r.item_id },
      { key: 'qty', label: 'stk.qty', fmt: 'number' }, { key: 'unit_cost', label: 'stk.unit_cost', fmt: 'money' }, { key: 'reason', label: 'f.reason' }],
    create: { label: 'stk.receive', perm: ['inventory.move'], path: '/admin/inventory/receipts', done: 'stk.moved',
      fields: [whField(), itemField, qty, { name: 'unitCost', label: 'stk.unit_cost', type: 'number', required: true, min: 0 }, { name: 'batchNo', label: 'stk.batch', type: 'text', maxLength: 60 }, { name: 'expiresOn', label: 'stk.expires', type: 'date' }],
      body: v => clean({ warehouseId: v.warehouseId, itemId: v.itemId, qty: num(v.qty), unitCost: num(v.unitCost), batchNo: v.batchNo, expiresOn: v.expiresOn }) },
  };
  const issueC: ResourceConfig = { ...moveC, title: 'stk.issue', create: { label: 'stk.issue', perm: ['inventory.move'], path: '/admin/inventory/issues', done: 'stk.moved', fields: [whField(), itemField, qty, reason],
    body: v => ({ warehouseId: v.warehouseId, itemId: v.itemId, qty: num(v.qty), reason: v.reason }) } };
  const transferC: ResourceConfig = { ...moveC, title: 'stk.transfer', create: { label: 'stk.transfer', perm: ['inventory.move'], path: '/admin/inventory/transfers', done: 'stk.moved',
    fields: [whField('fromWarehouseId', 'stk.from'), whField('toWarehouseId', 'stk.to'), itemField, qty, reason], body: v => ({ fromWarehouseId: v.fromWarehouseId, toWarehouseId: v.toWarehouseId, itemId: v.itemId, qty: num(v.qty), reason: v.reason }) } };
  const adjC: ResourceConfig = { ...moveC, title: 'stk.adjust', note: 'stk.adjust_note', create: { label: 'stk.adjust', perm: ['inventory.adjust.request'], path: '/admin/inventory/adjustments', done: 'stk.adjust_sent',
    fields: [whField(), itemField, { name: 'kind', label: 'stk.kind', type: 'select', required: true, options: opts('stk.adj.', ADJ_KIND) }, { name: 'qtyDelta', label: 'stk.delta', type: 'number', required: true, hint: 'stk.delta_hint' },
      { name: 'unitCost', label: 'stk.unit_cost', type: 'number', min: 0, hint: 'stk.cost_hint' }, reason],
    body: v => clean({ warehouseId: v.warehouseId, itemId: v.itemId, kind: v.kind, qtyDelta: num(v.qtyDelta), unitCost: num(v.unitCost), reason: v.reason }) } };
  const lowC: ResourceConfig = { title: 'stk.low', path: '/admin/inventory/reports/low-stock', rowKey: 'item_id', empty: 'stk.no_low', embedded: true,
    columns: [{ key: 'code', label: 'stk.warehouse', ltr: true }, { key: 'sku', label: 'stk.sku', ltr: true }, { key: 'name', label: 'stk.item' }, { key: 'qty', label: 'stk.qty', fmt: 'number' }, { key: 'min_qty', label: 'stk.min', fmt: 'number' }] };
  const expC: ResourceConfig = { title: 'stk.expiring', path: '/admin/inventory/reports/expiring', rowKey: 'lot_id', empty: 'stk.no_expiring', embedded: true,
    columns: [{ key: 'warehouse', label: 'stk.warehouse', ltr: true }, { key: 'name', label: 'stk.item' }, { key: 'batch_no', label: 'stk.batch', ltr: true }, { key: 'expires_on', label: 'stk.expires', fmt: 'date' }, { key: 'qty', label: 'stk.qty', fmt: 'number' }, { key: 'expired', label: 'stk.expired', fmt: 'bool' }] };
  const valC: ResourceConfig = { title: 'stk.valuation', path: '/admin/inventory/reports/valuation', rowKey: 'warehouse_id', empty: 'stk.no_warehouses', embedded: true,
    columns: [{ key: 'code', label: 'stk.warehouse', ltr: true }, { key: 'value', label: 'stk.value', fmt: 'money' }] };
  return { itemsC, whC, moveC, issueC, transferC, adjC, lowC, expC, valC };
}
export { MOVE_KIND };

export function InventoryPage() {
  const { t } = useI18n(); const { can } = useAuth();
  const [wh, setWh] = useState<Opt[]>([]); const [items, setItems] = useState<Opt[]>([]); const [n, setN] = useState(0);
  useEffect(() => {
    api<any[]>('GET', '/admin/inventory/warehouses').then(r => setWh(r.map(w => raw(w.id, `${w.code} · ${w.name}`)))).catch(() => setWh([]));
    api<any[]>('GET', '/admin/inventory/items').then(r => setItems(r.map(i => raw(i.id, `${i.sku} · ${i.name}`)))).catch(() => setItems([]));
  }, [n]);
  const c = useMemo(() => inventoryConfigs(wh, items), [wh, items]);
  const refreshAfter = (cfg: ResourceConfig): ResourceConfig => ({ ...cfg, create: cfg.create && { ...cfg.create, body: v => { setTimeout(() => setN(x => x + 1), 0); return (cfg.create!.body ?? (x => x))(v); } } });
  const tabs = [
    { key: 'low', title: t('stk.low'), body: () => <ResourcePage config={c.lowC} /> },
    { key: 'items', title: t('stk.items'), body: () => <ResourcePage config={refreshAfter(c.itemsC)} /> },
    { key: 'warehouses', title: t('stk.warehouses'), body: () => <ResourcePage config={refreshAfter(c.whC)} /> },
    ...(can('inventory.move') ? [{ key: 'receive', title: t('stk.receive'), body: () => <ResourcePage config={c.moveC} /> }, { key: 'issue', title: t('stk.issue'), body: () => <ResourcePage config={c.issueC} /> }, { key: 'transfer', title: t('stk.transfer'), body: () => <ResourcePage config={c.transferC} /> }]
      : [{ key: 'moves', title: t('stk.movements'), body: () => <ResourcePage config={c.moveC} /> }]),
    ...(can('inventory.adjust.request') ? [{ key: 'adjust', title: t('stk.adjust'), body: () => <ResourcePage config={c.adjC} /> }] : []),
    { key: 'expiring', title: t('stk.expiring'), body: () => <ResourcePage config={c.expC} /> },
    { key: 'valuation', title: t('stk.valuation'), body: () => <ResourcePage config={c.valC} /> },
  ];
  return <Page title={t('stk.title')} intro={t('stk.intro')}><Tabs label={t('stk.title')} tabs={tabs} /></Page>;
}
