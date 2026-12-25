import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { enumOf, Facts, FieldDef, opts, Opt, ResourceConfig, ResourcePage, useFormat, useRecord } from '../components/Resource';

const SUP_ST = ['pending', 'approved', 'suspended', 'rejected'];
const PR_ST = ['draft', 'pending_approval', 'approved', 'rejected', 'cancelled', 'ordered'];
const PO_ST = ['draft', 'issued', 'partially_received', 'received', 'cancelled'];
const INV_ST = ['on_hold', 'matched', 'pending_approval', 'approved', 'paid', 'rejected', 'void'];
const HOLD = ['quantity_exceeds_received', 'price_variance'];
const DOC_KIND = ['registration', 'tax', 'insurance', 'contract', 'other'];
const PAY_METHOD = ['cash', 'bank'];
const AGING = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'];
const reason5 = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 5, maxLength: 500 };
const raw = (value: string, l: string): Opt => ({ value, l, raw: true });
const num = (v: string) => Number(String(v).replace(',', '.'));
const today = () => new Date().toISOString().slice(0, 10);

/** Names for pickers and lists: suppliers (everyone in procurement), accounts, warehouses and money sources when the reader may see them. */
function useProcLookups() {
  const { can } = useAuth();
  const [lk, setLk] = useState<{ suppliers: any[]; accounts: Opt[]; warehouses: Opt[]; sources: Opt[] }>({ suppliers: [], accounts: [], warehouses: [], sources: [] });
  useEffect(() => {
    const get = (ok: boolean, p: string) => (ok ? api<any[]>('GET', p).catch(() => []) : Promise.resolve([]));
    Promise.all([get(can('procurement.read'), '/admin/procurement/suppliers'), get(can('procurement.pr.create', 'procurement.po.manage'), '/admin/finance/accounts/postable'), get(can('inventory.read') && can('procurement.receive'), '/admin/inventory/warehouses'),
      get(can('procurement.pay') && can('treasury.read'), '/admin/finance/registers'), get(can('procurement.pay') && can('treasury.read'), '/admin/finance/banks')])
      .then(([s, a, w, r, b]) => setLk({ suppliers: s, accounts: a.map((x: any) => raw(x.id, `${x.code} · ${x.name}`)), warehouses: w.map((x: any) => raw(x.id, `${x.code} · ${x.name}`)), sources: [...r.map((x: any) => raw(x.account_id, `💵 ${x.name}`)), ...b.map((x: any) => raw(x.account_id, `🏦 ${x.name}`))] }));
  }, [can]);
  return lk;
}
const supplierName = (list: any[], id: unknown) => list.find(s => s.id === id)?.name ?? null;

/** A table of editable lines. Each column is a text, number, date or select input; labels carry the line number so each input has its own accessible name. */
type Col = { key: string; label: string; type?: 'text' | 'number' | 'date' | 'select'; options?: Opt[]; required?: boolean; step?: string; min?: number; maxLength?: number; readOnly?: boolean };
function LineGrid({ cols, rows, set, remove }: { cols: Col[]; rows: Record<string, string>[]; set: (i: number, k: string, v: string) => void; remove?: (i: number) => void }) {
  const { t } = useI18n();
  return <table className="table"><thead><tr>{cols.map(c => <th key={c.key}>{t(c.label)}</th>)}{remove && <th />}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i} data-line={i}>{cols.map(c => <td key={c.key}>{c.readOnly ? r[c.key] : c.type === 'select'
      ? <select aria-label={`${t(c.label)} ${i + 1}`} value={r[c.key] ?? ''} onChange={e => set(i, c.key, e.target.value)} required={c.required}><option value="">—</option>{(c.options ?? []).map(o => <option key={o.value} value={o.value}>{o.raw ? o.l : t(o.l)}</option>)}</select>
      : <input aria-label={`${t(c.label)} ${i + 1}`} type={c.type ?? 'text'} step={c.step} min={c.min} maxLength={c.maxLength} value={r[c.key] ?? ''} onChange={e => set(i, c.key, e.target.value)} required={c.required} />}</td>)}
      {remove && <td>{rows.length > 1 && <button type="button" className="btn btn-small btn-ghost" onClick={() => remove(i)}>{t('ctr.item_remove')}</button>}</td>}</tr>)}</tbody></table>;
}
function useLines(initial: Record<string, string>[]) {
  const [rows, setRows] = useState(initial);
  return { rows, setRows, set: (i: number, k: string, v: string) => setRows(rs => rs.map((r, n) => (n === i ? { ...r, [k]: v } : r))), remove: (i: number) => setRows(rs => rs.filter((_, n) => n !== i)) };
}

// ---------------- purchase requests ----------------
export function prBody(v: { justification: string; neededBy: string }, lines: Record<string, string>[]) {
  return { justification: v.justification.trim(), ...(v.neededBy ? { neededBy: v.neededBy } : {}),
    lines: lines.map(l => ({ description: l.description.trim(), qty: num(l.qty), estUnitPrice: num(l.estUnitPrice), ...(l.expenseAccountId ? { expenseAccountId: l.expenseAccountId } : {}) })) };
}
function NewRequest({ accounts, onDone }: { accounts: Opt[]; onDone: () => void }) {
  const { t } = useI18n(); const [v, setV] = useState({ justification: '', neededBy: '' }); const L = useLines([{ description: '', qty: '1', estUnitPrice: '' }]); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', '/admin/procurement/requests', prBody(v, L.rows)); setV({ justification: '', neededBy: '' }); L.setRows([{ description: '', qty: '1', estUnitPrice: '' }]); setOk(true); onDone(); } catch (x) { setErr(x); } };
  return <details className="card"><summary><strong>{t('pr.new')}</strong></summary><form onSubmit={send} aria-label={t('pr.new')}>
    <ErrorBox error={err} />{ok && <Notice kind="ok">{t('pr.created')}</Notice>}
    <div className="grid-form"><Field label={t('pr.justification')}><input value={v.justification} onChange={e => setV(o => ({ ...o, justification: e.target.value }))} required minLength={5} maxLength={500} /></Field><Field label={t('pr.needed_by')}><input type="date" value={v.neededBy} onChange={e => setV(o => ({ ...o, neededBy: e.target.value }))} /></Field></div>
    <LineGrid cols={[{ key: 'description', label: 'pr.description', required: true, maxLength: 300 }, { key: 'qty', label: 'pr.qty', type: 'number', step: '0.001', min: 0.001, required: true }, { key: 'estUnitPrice', label: 'pr.est_price', type: 'number', step: '0.01', min: 0, required: true }, ...(accounts.length ? [{ key: 'expenseAccountId', label: 'pr.expense_account', type: 'select' as const, options: accounts }] : [])]} rows={L.rows} set={L.set} remove={L.remove} />
    <div className="row"><button type="button" className="btn btn-small" onClick={() => L.setRows(r => [...r, { description: '', qty: '1', estUnitPrice: '' }])}>{t('ctr.item_add')}</button><button className="btn btn-primary">{t('pr.save')}</button></div>
    <p className="small muted">{t('pr.new_hint')}</p>
  </form></details>;
}
function PrDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/procurement/requests/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <><p dir="auto">{data.justification}</p><table className="table"><thead><tr><th>{t('pr.description')}</th><th>{t('pr.qty')}</th><th>{t('pr.est_price')}</th></tr></thead><tbody>{(data.lines ?? []).map((l: any) => <tr key={l.id}><td>{l.description}</td><td>{l.qty}</td><td>{fmt(l.est_unit_price, 'money')}</td></tr>)}</tbody></table></>;
}
const requestsConfig: ResourceConfig = {
  title: 'pr.title', intro: 'pr.intro', path: '/admin/procurement/requests', rowKey: 'id', empty: 'pr.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('pr.st.', PR_ST) }],
  columns: [{ key: 'pr_no', label: 'pr.no', ltr: true }, { key: 'status', label: 'f.status', fmt: enumOf('pr.st.', PR_ST) }, { key: 'total', label: 'pr.total', fmt: 'money' }, { key: 'needed_by', label: 'pr.needed_by', fmt: 'date' }, { key: 'created_at', label: 'f.created', fmt: 'date' }],
  detail: row => <PrDetail id={row.id} />,
  actions: [
    { key: 'submit', label: 'pr.submit', perm: ['procurement.pr.create'], when: (r, me) => r.status === 'draft' && r.requester_id === me.id, method: 'POST', path: r => `/admin/procurement/requests/${r.id}/submit`, done: 'pr.submitted' },
    { key: 'cancel', label: 'pr.cancel', perm: ['procurement.pr.create'], when: (r, me) => r.status === 'draft' && r.requester_id === me.id, method: 'POST', path: r => `/admin/procurement/requests/${r.id}/cancel`, done: 'pr.cancelled', danger: true },
  ],
};
function Requests({ accounts }: { accounts: Opt[] }) { const { can } = useAuth(); const [n, setN] = useState(0); return <div>{can('procurement.pr.create') && <NewRequest accounts={accounts} onDone={() => setN(x => x + 1)} />}<ResourcePage key={n} config={requestsConfig} /></div>; }

// ---------------- purchase orders ----------------
function NewOrder({ suppliers, onDone }: { suppliers: any[]; onDone: () => void }) {
  const { t } = useI18n(); const fmt = useFormat();
  const [prs, setPrs] = useState<any[]>([]); const [prId, setPrId] = useState(''); const [supplierId, setSupplier] = useState(''); const [expected, setExpected] = useState(''); const [notes, setNotes] = useState('');
  const L = useLines([]); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  useEffect(() => { api<any[]>('GET', '/admin/procurement/requests?status=approved').then(setPrs).catch(() => setPrs([])); }, []);
  useEffect(() => { if (!prId) { L.setRows([]); return; } api<any>('GET', `/admin/procurement/requests/${prId}`).then(p => L.setRows((p.lines ?? []).map((l: any) => ({ prLineId: l.id, description: l.description, qty: l.qty, unitPrice: l.est_unit_price })))).catch(setErr); }, [prId]); // eslint-disable-line react-hooks/exhaustive-deps
  const approved = suppliers.filter(s => s.status === 'approved');
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', '/admin/procurement/orders', { prId, supplierId, ...(expected ? { expectedDate: expected } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}), lines: L.rows.filter(l => l.qty !== '' && num(l.qty) > 0).map(l => ({ prLineId: l.prLineId, qty: num(l.qty), unitPrice: num(l.unitPrice) })) }); setPrId(''); setOk(true); onDone(); } catch (x) { setErr(x); } };
  return <details className="card"><summary><strong>{t('po.new')}</strong></summary><form onSubmit={send} aria-label={t('po.new')}>
    <ErrorBox error={err} />{ok && <Notice kind="ok">{t('po.created')}</Notice>}
    <div className="grid-form">
      <Field label={t('po.from_request')}><select value={prId} onChange={e => setPrId(e.target.value)} required><option value="">—</option>{prs.map(p => <option key={p.id} value={p.id}>{p.pr_no} · {fmt(p.total, 'money')}</option>)}</select></Field>
      <Field label={t('po.supplier')} hint={t('po.supplier_hint')}><select value={supplierId} onChange={e => setSupplier(e.target.value)} required><option value="">—</option>{approved.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label={t('po.expected')}><input type="date" value={expected} onChange={e => setExpected(e.target.value)} /></Field>
      <Field label={t('ctr.notes')}><input value={notes} onChange={e => setNotes(e.target.value)} maxLength={500} /></Field>
    </div>
    {prs.length === 0 && <Notice>{t('po.no_approved_request')}</Notice>}
    {L.rows.length > 0 && <><LineGrid cols={[{ key: 'description', label: 'pr.description', readOnly: true }, { key: 'qty', label: 'pr.qty', type: 'number', step: '0.001', min: 0 }, { key: 'unitPrice', label: 'po.unit_price', type: 'number', step: '0.01', min: 0, required: true }]} rows={L.rows} set={L.set} /><p className="small muted">{t('po.lines_hint')}</p></>}
    <button className="btn btn-primary" disabled={L.rows.length === 0}>{t('po.save')}</button>
  </form></details>;
}
function PoDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/procurement/orders/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <table className="table"><thead><tr><th>{t('pr.description')}</th><th>{t('pr.qty')}</th><th>{t('po.unit_price')}</th><th>{t('po.received')}</th><th>{t('po.rejected')}</th><th>{t('po.invoiced')}</th></tr></thead>
    <tbody>{(data.lines ?? []).map((l: any) => <tr key={l.id}><td>{l.description}</td><td>{l.qty}</td><td>{fmt(l.unit_price, 'money')}</td><td>{l.received_qty}</td><td>{l.rejected_qty}</td><td>{l.invoiced_qty}</td></tr>)}</tbody></table>;
}
const ordersConfig = (suppliers: any[]): ResourceConfig => ({
  title: 'po.title', path: '/admin/procurement/orders', rowKey: 'id', empty: 'po.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('po.st.', PO_ST) }],
  columns: [{ key: 'po_no', label: 'po.no', ltr: true }, { key: 'supplier', label: 'po.supplier', get: r => supplierName(suppliers, r.supplier_id) }, { key: 'status', label: 'f.status', fmt: enumOf('po.st.', PO_ST) }, { key: 'total', label: 'pr.total', fmt: 'money' }, { key: 'expected_date', label: 'po.expected', fmt: 'date' }],
  detail: row => <PoDetail id={row.id} />,
  actions: [
    { key: 'issue', label: 'po.issue', perm: ['procurement.po.manage'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/procurement/orders/${r.id}/issue`, done: 'po.issued' },
    { key: 'cancel', label: 'po.cancel', perm: ['procurement.po.manage'], when: r => ['draft', 'issued'].includes(r.status), method: 'POST', path: r => `/admin/procurement/orders/${r.id}/cancel`, fields: [reason5], done: 'po.cancelled', danger: true },
  ],
});
function Orders({ suppliers }: { suppliers: any[] }) { const { can } = useAuth(); const [n, setN] = useState(0); const c = useMemo(() => ordersConfig(suppliers), [suppliers]); return <div>{can('procurement.po.manage') && <NewOrder suppliers={suppliers} onDone={() => setN(x => x + 1)} />}<ResourcePage key={n} config={c} /></div>; }

// ---------------- goods receipts ----------------
/** What is still to come on an order line. */
export const outstanding = (l: { qty: string; received_qty: string; rejected_qty: string }) => Math.max(0, Math.round((num(l.qty) - num(l.received_qty) - num(l.rejected_qty)) * 1000) / 1000);
function Receive({ warehouses, onDone }: { warehouses: Opt[]; onDone: () => void }) {
  const { t } = useI18n(); const [pos, setPos] = useState<any[]>([]); const [poId, setPo] = useState(''); const [wh, setWh] = useState(''); const [note, setNote] = useState(''); const L = useLines([]); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  useEffect(() => { Promise.all([api<any[]>('GET', '/admin/procurement/orders?status=issued').catch(() => []), api<any[]>('GET', '/admin/procurement/orders?status=partially_received').catch(() => [])]).then(([a, b]) => setPos([...a, ...b])); }, []);
  useEffect(() => { if (!poId) { L.setRows([]); return; } api<any>('GET', `/admin/procurement/orders/${poId}`).then(p => L.setRows((p.lines ?? []).filter((l: any) => outstanding(l) > 0).map((l: any) => ({ poLineId: l.id, description: l.description, due: String(outstanding(l)), qtyAccepted: '', qtyRejected: '', batchNo: '', expiresOn: '' })))).catch(setErr); }, [poId]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setOk(false);
    const lines = L.rows.filter(l => l.qtyAccepted !== '' || l.qtyRejected !== '').map(l => ({ poLineId: l.poLineId, qtyAccepted: l.qtyAccepted === '' ? 0 : num(l.qtyAccepted), ...(l.qtyRejected !== '' ? { qtyRejected: num(l.qtyRejected) } : {}), ...(l.batchNo.trim() ? { batchNo: l.batchNo.trim() } : {}), ...(l.expiresOn ? { expiresOn: l.expiresOn } : {}) }));
    try { if (!lines.length) throw new ApiError(0, 'nothing_received', ''); await api('POST', '/admin/procurement/receipts', { poId, warehouseId: wh, ...(note.trim() ? { note: note.trim() } : {}), lines }); setPo(''); setOk(true); onDone(); } catch (x) { setErr(x); }
  };
  return <details className="card" open><summary><strong>{t('grn.new')}</strong></summary><form onSubmit={send} aria-label={t('grn.new')}>
    <ErrorBox error={err} />{ok && <Notice kind="ok">{t('grn.created')}</Notice>}
    <div className="grid-form">
      <Field label={t('grn.order')}><select value={poId} onChange={e => setPo(e.target.value)} required><option value="">—</option>{pos.map(p => <option key={p.id} value={p.id}>{p.po_no}</option>)}</select></Field>
      <Field label={t('grn.warehouse')}><select value={wh} onChange={e => setWh(e.target.value)} required><option value="">—</option>{warehouses.map(w => <option key={w.value} value={w.value}>{w.l}</option>)}</select></Field>
      <Field label={t('grn.note')}><input value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></Field>
    </div>
    {L.rows.length > 0 && <LineGrid cols={[{ key: 'description', label: 'pr.description', readOnly: true }, { key: 'due', label: 'grn.due', readOnly: true }, { key: 'qtyAccepted', label: 'grn.accepted', type: 'number', step: '0.001', min: 0 }, { key: 'qtyRejected', label: 'grn.rejected', type: 'number', step: '0.001', min: 0 }, { key: 'batchNo', label: 'grn.batch', maxLength: 60 }, { key: 'expiresOn', label: 'grn.expires', type: 'date' }]} rows={L.rows} set={L.set} />}
    <p className="small muted">{t('grn.hint')}</p>
    <button className="btn btn-primary" disabled={L.rows.length === 0}>{t('grn.save')}</button>
  </form></details>;
}
const receiptsConfig: ResourceConfig = {
  title: 'grn.title', path: '/admin/procurement/receipts', rowKey: 'id', empty: 'grn.empty', embedded: true,
  columns: [{ key: 'grn_no', label: 'grn.no', ltr: true }, { key: 'accepted', label: 'grn.accepted' }, { key: 'rejected', label: 'grn.rejected' }, { key: 'created_at', label: 'f.created', fmt: 'datetime' }],
};
function Receipts({ warehouses }: { warehouses: Opt[] }) { const { t } = useI18n(); const { can } = useAuth(); const [n, setN] = useState(0); return <div>{can('procurement.receive') && (warehouses.length ? <Receive warehouses={warehouses} onDone={() => setN(x => x + 1)} /> : <Notice kind="warn">{t('grn.no_warehouse')}</Notice>)}<ResourcePage key={n} config={receiptsConfig} /></div>; }

// ---------------- supplier invoices ----------------
/** Lines to invoice: what was received and not yet invoiced, at the order price. */
export const toInvoice = (l: { received_qty: string; invoiced_qty: string }) => Math.max(0, Math.round((num(l.received_qty) - num(l.invoiced_qty)) * 1000) / 1000);
function RecordInvoice({ onDone }: { onDone: () => void }) {
  const { t } = useI18n(); const [pos, setPos] = useState<any[]>([]); const [poId, setPo] = useState(''); const [v, setV] = useState({ invoiceNo: '', invoiceDate: today(), dueDate: '', tax: '' }); const L = useLines([]);
  const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState<'' | 'matched' | 'on_hold'>(''); const [maybeDup, setMaybeDup] = useState(false); const [confirm, setConfirm] = useState(false);
  useEffect(() => { Promise.all([api<any[]>('GET', '/admin/procurement/orders?status=partially_received').catch(() => []), api<any[]>('GET', '/admin/procurement/orders?status=received').catch(() => [])]).then(([a, b]) => setPos([...a, ...b])); }, []);
  useEffect(() => { if (!poId) { L.setRows([]); return; } api<any>('GET', `/admin/procurement/orders/${poId}`).then(p => L.setRows((p.lines ?? []).filter((l: any) => toInvoice(l) > 0).map((l: any) => ({ poLineId: l.id, description: l.description, qty: String(toInvoice(l)), unitPrice: l.unit_price })))).catch(setErr); }, [poId]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const send = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setOk('');
    const body = { poId, invoiceNo: v.invoiceNo.trim(), invoiceDate: v.invoiceDate, ...(v.dueDate ? { dueDate: v.dueDate } : {}), ...(v.tax !== '' ? { tax: num(v.tax) } : {}), ...(confirm ? { confirmNotDuplicate: true } : {}), lines: L.rows.filter(l => l.qty !== '' && num(l.qty) > 0).map(l => ({ poLineId: l.poLineId, qty: num(l.qty), unitPrice: num(l.unitPrice) })) };
    try { const r = await api<any>('POST', '/admin/procurement/invoices', body); setPo(''); setMaybeDup(false); setConfirm(false); setOk(r?.status === 'on_hold' ? 'on_hold' : 'matched'); onDone(); }
    catch (x) { if (x instanceof ApiError && x.code === 'possible_duplicate_invoice') setMaybeDup(true); setErr(x); }
  };
  return <details className="card"><summary><strong>{t('inv.new')}</strong></summary><form onSubmit={send} aria-label={t('inv.new')}>
    <ErrorBox error={err} />{ok === 'matched' && <Notice kind="ok">{t('inv.created')}</Notice>}{ok === 'on_hold' && <Notice kind="warn">{t('inv.created_on_hold')}</Notice>}
    <div className="grid-form">
      <Field label={t('grn.order')}><select value={poId} onChange={e => setPo(e.target.value)} required><option value="">—</option>{pos.map(p => <option key={p.id} value={p.id}>{p.po_no}</option>)}</select></Field>
      <Field label={t('inv.no')}><input dir="ltr" value={v.invoiceNo} onChange={set('invoiceNo')} required maxLength={80} /></Field>
      <Field label={t('inv.date')}><input type="date" value={v.invoiceDate} onChange={set('invoiceDate')} required /></Field>
      <Field label={t('inv.due')}><input type="date" value={v.dueDate} onChange={set('dueDate')} /></Field>
      <Field label={t('inv.tax')} hint={t('inv.tax_hint')}><input type="number" step="0.01" min={0} value={v.tax} onChange={set('tax')} /></Field>
    </div>
    {L.rows.length > 0 && <LineGrid cols={[{ key: 'description', label: 'pr.description', readOnly: true }, { key: 'qty', label: 'pr.qty', type: 'number', step: '0.001', min: 0 }, { key: 'unitPrice', label: 'po.unit_price', type: 'number', step: '0.01', min: 0, required: true }]} rows={L.rows} set={L.set} />}
    {maybeDup && <label className="check"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> {t('inv.confirm_not_duplicate')}</label>}
    <p className="small muted">{t('inv.hint')}</p>
    <button className="btn btn-primary" disabled={L.rows.length === 0}>{t('inv.save')}</button>
  </form></details>;
}
function InvoiceDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/procurement/invoices/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <><Facts items={[['inv.net', fmt(data.net, 'money')], ['inv.tax', fmt(data.tax, 'money')], ['inv.total', fmt(data.total, 'money')], ['inv.due', fmt(data.due_date, 'date')]]} />
    <table className="table"><thead><tr><th>{t('pr.qty')}</th><th>{t('inv.price')}</th><th>{t('inv.order_price')}</th></tr></thead><tbody>{(data.lines ?? []).map((l: any) => <tr key={l.po_line_id} className={num(l.unit_price) > num(l.order_price) ? 'flagged' : undefined}><td>{l.qty}</td><td>{fmt(l.unit_price, 'money')}</td><td>{fmt(l.order_price, 'money')}</td></tr>)}</tbody></table></>;
}
function HoldReasons({ reasons }: { reasons: any[] }) { const fmt = useFormat(); return <>{(reasons ?? []).map((r, n) => <p key={n} className="small"><span className="badge badge-warn">{fmt(r.code, enumOf('inv.hold.', HOLD))}</span> <span dir="ltr">{r.detail}</span></p>)}</>; }
const invoicesConfig = (suppliers: any[], sources: Opt[]): ResourceConfig => ({
  title: 'inv.title', intro: 'inv.intro', path: '/admin/procurement/invoices', rowKey: 'id', empty: 'inv.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('inv.st.', INV_ST) }, ...(suppliers.length ? [{ name: 'supplierId', label: 'po.supplier', options: suppliers.map(s => raw(s.id, s.name)) }] : [])],
  columns: [{ key: 'invoice_no', label: 'inv.no', ltr: true }, { key: 'supplier', label: 'po.supplier', get: r => supplierName(suppliers, r.supplier_id) }, { key: 'invoice_date', label: 'inv.date', fmt: 'date' }, { key: 'total', label: 'inv.total', fmt: 'money' }, { key: 'status', label: 'f.status', fmt: enumOf('inv.st.', INV_ST) }, { key: 'hold', label: 'inv.hold_reasons', fmt: 'number', get: r => (r.hold_reasons ?? []).length || null }],
  detail: row => <div><HoldReasons reasons={row.hold_reasons} /><InvoiceDetail id={row.id} /></div>,
  actions: [
    { key: 'submit', label: 'inv.submit', perm: ['procurement.invoice.record'], when: r => r.status === 'matched', method: 'POST', path: r => `/admin/procurement/invoices/${r.id}/submit`, done: 'inv.submitted' },
    { key: 'exception', label: 'inv.exception', perm: ['procurement.invoice.record'], when: r => r.status === 'on_hold' && !(r.hold_reasons ?? []).some((h: any) => h.code === 'quantity_exceeds_received'), method: 'POST', path: r => `/admin/procurement/invoices/${r.id}/exception`, fields: [reason5], done: 'inv.exception_requested' },
    { key: 'void', label: 'inv.void', perm: ['procurement.invoice.record'], when: r => ['on_hold', 'matched', 'rejected'].includes(r.status), method: 'POST', path: r => `/admin/procurement/invoices/${r.id}/void`, fields: [reason5], done: 'inv.voided', danger: true },
    { key: 'pay', label: 'stl.pay', perm: ['procurement.pay'], when: r => r.status === 'approved', method: 'POST', path: r => `/admin/procurement/invoices/${r.id}/pay`, done: 'inv.paid',
      fields: [{ name: 'method', label: 'prl.method', type: 'select', required: true, options: opts('pm.', PAY_METHOD) }, { name: 'sourceAccountId', label: 'pm.source', type: 'select', required: true, options: sources, hint: 'pm.source_hint' }, { name: 'reference', label: 'prl.reference', type: 'text', required: true, minLength: 3, maxLength: 100, ltr: true }] },
  ],
});
function Invoices({ suppliers, sources }: { suppliers: any[]; sources: Opt[] }) { const { can } = useAuth(); const [n, setN] = useState(0); const c = useMemo(() => invoicesConfig(suppliers, sources), [suppliers, sources]); return <div>{can('procurement.invoice.record') && <RecordInvoice onDone={() => setN(x => x + 1)} />}<ResourcePage key={n} config={c} /></div>; }

// ---------------- suppliers ----------------
function SupplierDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { data, error, load } = useRecord(`/admin/procurement/suppliers/${id}`);
  const [d, setD] = useState({ kind: 'registration', reference: '', expiresOn: '' }); const [err, setErr] = useState<unknown>(null);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const add = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/procurement/suppliers/${id}/documents`, { kind: d.kind, ...(d.reference.trim() ? { reference: d.reference.trim() } : {}), ...(d.expiresOn ? { expiresOn: d.expiresOn } : {}) }); setD({ kind: 'registration', reference: '', expiresOn: '' }); await load(); } catch (x) { setErr(x); } };
  return <div className="columns-2">
    <Facts items={[['sup.tax_id', <span dir="ltr">{data.tax_id ?? '—'}</span>], ['sup.registration', <span dir="ltr">{data.registration_no ?? '—'}</span>], ['sup.contact', data.contact_name], ['f.phone', <span dir="ltr">{data.phone ?? '—'}</span>], ['emp.email', <span dir="ltr">{data.email ?? '—'}</span>], ['sup.address', data.address], ['emp.bank', <span dir="ltr">{data.bank_account ?? '—'}</span>]]} />
    <div><h3>{t('sup.documents')}</h3><ErrorBox error={err} />{(data.documents ?? []).length === 0 ? <p className="muted small">{t('sup.no_documents')}</p> : <ul>{data.documents.map((x: any) => <li key={x.id}>{fmt(x.kind, enumOf('sup.doc.', DOC_KIND))}{x.reference ? ` · ${x.reference}` : ''}{x.expires_on ? ` · ${t('sup.expires')} ${fmt(x.expires_on, 'date')}` : ''}</li>)}</ul>}
      {can('procurement.supplier.manage') && <form className="row" onSubmit={add} aria-label={t('sup.add_document')}>
        <select aria-label={t('sup.doc_kind')} value={d.kind} onChange={e => setD(o => ({ ...o, kind: e.target.value }))}>{opts('sup.doc.', DOC_KIND).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select>
        <input aria-label={t('sup.doc_ref')} value={d.reference} onChange={e => setD(o => ({ ...o, reference: e.target.value }))} maxLength={200} />
        <input aria-label={t('sup.expires')} type="date" value={d.expiresOn} onChange={e => setD(o => ({ ...o, expiresOn: e.target.value }))} />
        <button className="btn btn-small">{t('sup.add_document')}</button></form>}
      <p className="small muted">{t('sup.documents_hint')}</p></div>
  </div>;
}
const supplierFields: FieldDef[] = [{ name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 200 }, { name: 'taxId', label: 'sup.tax_id', type: 'text', maxLength: 60, ltr: true, hint: 'sup.tax_id_hint' }, { name: 'registrationNo', label: 'sup.registration', type: 'text', maxLength: 60, ltr: true },
  { name: 'contactName', label: 'sup.contact', type: 'text', maxLength: 150 }, { name: 'phone', label: 'f.phone', type: 'text', maxLength: 40, ltr: true }, { name: 'email', label: 'emp.email', type: 'text', maxLength: 200, ltr: true }, { name: 'address', label: 'sup.address', type: 'text', maxLength: 300 }, { name: 'bankAccount', label: 'emp.bank', type: 'text', maxLength: 60, ltr: true, hint: 'emp.encrypted_hint' }];
const suppliersConfig: ResourceConfig = {
  title: 'sup.title', intro: 'sup.intro', path: '/admin/procurement/suppliers', rowKey: 'id', empty: 'sup.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('sup.st.', SUP_ST) }],
  columns: [{ key: 'name', label: 'f.name' }, { key: 'tax_id', label: 'sup.tax_id', ltr: true }, { key: 'status', label: 'f.status', fmt: enumOf('sup.st.', SUP_ST) }, { key: 'created_at', label: 'f.created', fmt: 'date' }],
  detail: row => <SupplierDetail id={row.id} />,
  create: { label: 'sup.create', perm: ['procurement.supplier.manage'], path: '/admin/procurement/suppliers', done: 'sup.created', fields: supplierFields },
  actions: [{ key: 'decide', label: 'f.decide', perm: ['procurement.supplier.approve'], method: 'POST', path: r => `/admin/procurement/suppliers/${r.id}/decision`, done: 'f.decided',
    fields: [{ name: 'decision', label: 'f.decision', type: 'select', required: true, options: opts('sup.st.', ['approved', 'suspended', 'rejected']) }, { name: 'reason', label: 'f.reason', type: 'text', maxLength: 500 }] }],
};

// ---------------- reports ----------------
function ProcReports() {
  const { t } = useI18n(); const fmt = useFormat(); const [asOf, setAsOf] = useState(today());
  const aging = useRecord(`/admin/procurement/reports/ap-aging?asOf=${asOf}`); const bal = useRecord<any[]>('/admin/procurement/reports/supplier-balances'); const perf = useRecord<any[]>('/admin/procurement/reports/supplier-performance');
  const ratio = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : t('rep.not_measurable'));
  return <div className="embedded">
    <h3>{t('prep.aging')}</h3><Field label={t('rep.as_of')}><input type="date" value={asOf} onChange={e => e.target.value && setAsOf(e.target.value)} /></Field>
    <ErrorBox error={aging.error} />{aging.data && <Facts items={[...AGING.map(k => [`prep.b.${k}`, fmt(aging.data.buckets[k], 'money')] as [string, ReactNode]), ['tb.totals', fmt(aging.data.total, 'money')]]} />}
    <div className="columns-2">
      <div><h3>{t('prep.balances')}</h3><ErrorBox error={bal.error} />{bal.data && (bal.data.length === 0 ? <p className="muted small">{t('rep.nothing')}</p> : <table className="table"><tbody>{bal.data.map(b => <tr key={b.supplier_id}><td>{b.name}</td><td>{fmt(b.owed, 'money')}</td></tr>)}</tbody></table>)}</div>
      <div><h3>{t('prep.performance')}</h3><ErrorBox error={perf.error} />{perf.data && (perf.data.length === 0 ? <p className="muted small">{t('rep.nothing')}</p> : <table className="table"><thead><tr><th>{t('f.name')}</th><th>{t('prep.orders')}</th><th>{t('prep.on_time')}</th><th>{t('prep.rejected_share')}</th><th>{t('prep.price_variance')}</th></tr></thead>
        <tbody>{perf.data.map(p => { const acc = num(p.accepted_qty), rej = num(p.rejected_qty); return <tr key={p.supplier_id} data-perf={p.supplier_id}><td>{p.name}</td><td>{p.orders}</td><td>{ratio(p.on_time_orders, p.measured_orders)}</td><td>{ratio(rej, acc + rej)}</td><td>{fmt(p.price_variance, 'money')}</td></tr>; })}</tbody></table>)}
        <p className="small muted">{t('prep.performance_note')}</p></div>
    </div>
  </div>;
}

export function ProcurementPage() {
  const { t } = useI18n(); const { can } = useAuth(); const lk = useProcLookups();
  const tabs: { key: string; title: string; body: () => ReactNode }[] = [{ key: 'requests', title: t('pr.title'), body: () => <Requests accounts={lk.accounts} /> }];
  tabs.push({ key: 'orders', title: t('po.title'), body: () => <Orders suppliers={lk.suppliers} /> }, { key: 'receipts', title: t('grn.title'), body: () => <Receipts warehouses={lk.warehouses} /> },
    { key: 'invoices', title: t('inv.title'), body: () => <Invoices suppliers={lk.suppliers} sources={lk.sources} /> }, { key: 'suppliers', title: t('sup.title'), body: () => <ResourcePage config={suppliersConfig} /> }, { key: 'reports', title: t('rep.title'), body: () => <ProcReports /> });
  return <Page title={t('proc.title')} intro={t('proc.intro')}>{can('procurement.read') ? <Tabs label={t('proc.title')} tabs={tabs} /> : null}</Page>;
}
