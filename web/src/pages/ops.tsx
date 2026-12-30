import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Facts, Opt, ResourceConfig, ResourcePage, useFormat, useRecord } from '../components/Resource';
import { StaffFiles } from '../components/Files';

const opts = (prefix: string, values: string[]): Opt[] => values.map(v => ({ value: v, l: `${prefix}${v}` }));
const ORDER_ST = ['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'completed', 'rejected', 'cancelled', 'delivery_failed'];
const CANCELLABLE = new Set(['pending', 'accepted', 'preparing', 'ready', 'delivery_failed']);
const PARTY_ST = ['pending', 'approved', 'suspended', 'rejected'];
const TICKET_ST = ['new', 'assigned', 'in_progress', 'waiting_customer', 'escalated', 'resolved', 'closed'];
const TICKET_CAT = ['order_problem', 'delivery_delay', 'missing_parcel', 'damaged_goods', 'payment', 'refund', 'merchant_complaint', 'driver_complaint', 'account_problem', 'technical_issue', 'other'];
const PRIORITY = ['low', 'normal', 'high', 'urgent'];
const SEGMENTS = ['new', 'active', 'inactive', 'vip', 'high_value', 'at_risk', 'frequent_complaints'];
const reason = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 3, maxLength: 500 };

// ---------------- orders ----------------
function OrderDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/orders/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const a = data.delivery_address ?? {};
  return (
    <div className="columns-2">
      <div>
        <Facts items={[['ord.subtotal', fmt(data.subtotal, 'money')], ['ord.discount', fmt(data.discount_total, 'money')], ['ord.delivery_fee', fmt(data.delivery_fee, 'money')], ['ord.tax', fmt(data.tax_total, 'money')], ['ord.total', fmt(data.total, 'money')],
          ['ord.payment', data.payment ? `${fmt(data.payment.status, 'enum:pay.st.')} · ${data.payment.provider}` : '—'], ['ord.tracking', data.parcel?.tracking_no], ['ord.address', [a.wilaya, a.commune, a.street].filter(Boolean).join('، ')]]} />
        <table className="table"><thead><tr><th>{t('ord.item')}</th><th>{t('ord.qty')}</th><th>{t('ord.line_total')}</th></tr></thead>
          <tbody>{(data.items ?? []).map((i: any, n: number) => <tr key={n}><td>{i.name}</td><td>{i.qty}</td><td>{fmt(i.line_total, 'money')}</td></tr>)}</tbody></table>
      </div>
      <div><h3>{t('ord.history')}</h3><ol className="timeline">{(data.events ?? []).map((e: any, n: number) => <li key={n}>{fmt(e.created_at, 'datetime')} · {fmt(e.to_status, 'enum:ord.st.')} <span className="muted">({fmt(e.actor_kind, 'enum:actor.')}){e.reason ? ` · ${e.reason}` : ''}</span></li>)}</ol></div>
    </div>
  );
}
export const ordersConfig: ResourceConfig = {
  title: 'ord.title', intro: 'ord.intro', path: '/admin/orders', rowKey: 'id', empty: 'ord.empty',
  filters: [{ name: 'status', label: 'f.status', options: opts('ord.st.', ORDER_ST) }],
  columns: [{ key: 'order_no', label: 'ord.no', ltr: true }, { key: 'merchant_name', label: 'ord.merchant' }, { key: 'status', label: 'f.status', fmt: 'enum:ord.st.' }, { key: 'total', label: 'ord.total', fmt: 'money' }, { key: 'created_at', label: 'f.created', fmt: 'datetime' }],
  detail: row => <OrderDetail id={row.id} />,
  actions: [
    { key: 'cancel', label: 'ord.cancel', perm: ['orders.manage'], when: r => CANCELLABLE.has(r.status), method: 'POST', path: r => `/admin/orders/${r.id}/transition`, fields: [reason], body: v => ({ to: 'cancelled', reason: v.reason?.trim() }), done: 'ord.cancelled', danger: true },
    { key: 'retry', label: 'ord.retry', perm: ['orders.manage'], when: r => r.status === 'delivery_failed', method: 'POST', path: r => `/admin/orders/${r.id}/transition`, fields: [reason], body: v => ({ to: 'ready', reason: v.reason?.trim() }), done: 'ord.retried' },
  ],
};

// ---------------- merchants ----------------
export const merchantsConfig: ResourceConfig = {
  title: 'mer.title', intro: 'mer.intro', path: '/admin/merchants', rowKey: 'id', empty: 'mer.empty',
  filters: [{ name: 'status', label: 'f.status', options: opts('party.st.', PARTY_ST) }],
  columns: [{ key: 'name', label: 'f.name' }, { key: 'phone', label: 'f.phone', ltr: true }, { key: 'status', label: 'f.status', fmt: 'enum:party.st.' }, { key: 'commission_rate', label: 'mer.commission', get: r => (r.commission_rate === null ? null : `${r.commission_rate}%`) }, { key: 'created_at', label: 'f.created', fmt: 'date' }],
  note: 'mer.note',
  detail: row => <StaffFiles purpose="merchant_document" entityId={row.id} writePerm="merchants.decide" title="files.merchant_docs" />,
  actions: [
    { key: 'decide', label: 'f.decide', perm: ['merchants.decide'], method: 'POST', path: r => `/admin/merchants/${r.id}/decision`, done: 'f.decided',
      fields: [{ name: 'status', label: 'f.decision', type: 'select', required: true, options: opts('party.st.', ['approved', 'rejected', 'suspended']) }, reason, { name: 'commissionRate', label: 'mer.commission_pct', type: 'number', min: 0, max: 100, hint: 'mer.commission_hint' }] },
    { key: 'commission', label: 'mer.change_commission', perm: ['merchants.decide'], when: r => r.status === 'approved', method: 'PATCH', path: r => `/admin/merchants/${r.id}/commission`, done: 'mer.commission_saved',
      fields: [{ name: 'rate', label: 'mer.commission_pct', type: 'number', required: true, min: 0, max: 100, initial: r => r.commission_rate ?? '' }, { ...reason, maxLength: 300 }] },
  ],
};

// ---------------- drivers ----------------
export const driversConfig: ResourceConfig = {
  title: 'drv.title', intro: 'drv.intro', path: '/admin/drivers', rowKey: 'user_id', empty: 'drv.empty',
  filters: [{ name: 'status', label: 'f.status', options: opts('party.st.', PARTY_ST) }],
  columns: [{ key: 'full_name', label: 'f.name' }, { key: 'phone', label: 'f.phone', ltr: true }, { key: 'vehicle_type', label: 'drv.vehicle', fmt: 'enum:veh.' }, { key: 'status', label: 'f.status', fmt: 'enum:party.st.' }, { key: 'availability', label: 'drv.availability', fmt: 'enum:avail.' }, { key: 'active_deliveries', label: 'drv.active', fmt: 'number' }, { key: 'last_seen_at', label: 'drv.last_seen', fmt: 'datetime' }],
  note: 'drv.note',
  detail: row => <StaffFiles purpose="driver_document" entityId={row.user_id} writePerm="drivers.decide" title="files.driver_docs" />,
  actions: [{ key: 'decide', label: 'f.decide', perm: ['drivers.decide'], method: 'POST', path: r => `/admin/drivers/${r.user_id}/decision`, done: 'f.decided',
    fields: [{ name: 'status', label: 'f.decision', type: 'select', required: true, options: opts('party.st.', ['approved', 'rejected', 'suspended']) }, reason, { name: 'maxActive', label: 'drv.max_active', type: 'number', min: 1, max: 20, hint: 'drv.max_active_hint' }] }],
};

// ---------------- support ----------------
function TicketDetail({ id, reload }: { id: string; reload: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { data, error, load } = useRecord(`/admin/support/tickets/${id}`);
  const [body, setBody] = useState(''); const [internal, setInternal] = useState(false); const [err, setErr] = useState<unknown>(null);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/support/tickets/${id}/comments`, { body: body.trim(), internal }); setBody(''); setInternal(false); await load(); await reload(); } catch (x) { setErr(x); } };
  return (
    <div className="columns-2">
      <div>
        <Facts items={[['tk.category', fmt(data.category, 'enum:tk.cat.')], ['tk.priority', fmt(data.priority, 'enum:tk.pri.')], ['tk.requester', fmt(data.requester_type, 'enum:actor.')], ['tk.channel', data.channel], ['tk.order', data.order?.order_no], ['tk.first_response', fmt(data.first_response_at, 'datetime')]]} />
        <p dir="auto">{data.description}</p>
        <StaffFiles purpose="ticket_attachment" entityId={id} writePerm="support.work" title="files.ticket" />
        <h3>{t('tk.conversation')}</h3>
        <ol className="timeline">{(data.comments ?? []).map((c: any) => <li key={c.id}>{fmt(c.created_at, 'datetime')} · {c.internal ? <strong>{t('tk.internal')}: </strong> : null}<span dir="auto">{c.body}</span></li>)}</ol>
        {can('support.work') && <form onSubmit={send} className="subform" aria-label={t('tk.reply')}>
          <ErrorBox error={err} />
          <Field label={t('tk.reply')}><textarea value={body} onChange={e => setBody(e.target.value)} rows={3} required maxLength={3000} /></Field>
          <label className="check"><input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} /> {t('tk.internal_note')}</label>
          <button className="btn btn-primary">{t('tk.send')}</button>
        </form>}
      </div>
      <div><h3>{t('ord.history')}</h3><ol className="timeline">{(data.events ?? []).map((e: any) => <li key={e.id}>{fmt(e.created_at, 'datetime')} · {fmt(e.to_status ?? e.kind, 'enum:tk.st.')}{e.note ? <span className="muted"> · {e.note}</span> : null}</li>)}</ol></div>
    </div>
  );
}
export const ticketsConfig: ResourceConfig = {
  title: 'tk.title', intro: 'tk.intro', path: '/admin/support/tickets', rowKey: 'id', empty: 'tk.empty',
  filters: [{ name: 'status', label: 'f.status', options: opts('tk.st.', TICKET_ST) }, { name: 'priority', label: 'tk.priority', options: opts('tk.pri.', PRIORITY) }, { name: 'category', label: 'tk.category', options: opts('tk.cat.', TICKET_CAT) }],
  search: { name: 'q', label: 'f.search' },
  columns: [{ key: 'ticket_no', label: 'tk.no', ltr: true }, { key: 'subject', label: 'tk.subject' }, { key: 'category', label: 'tk.category', fmt: 'enum:tk.cat.' }, { key: 'priority', label: 'tk.priority', fmt: 'enum:tk.pri.' }, { key: 'status', label: 'f.status', fmt: 'enum:tk.st.' }, { key: 'updated_at', label: 'f.updated', fmt: 'datetime' }],
  detail: (row, reload) => <TicketDetail id={row.id} reload={reload} />,
  actions: [
    { key: 'claim', label: 'tk.claim', perm: ['support.work'], when: (r, me) => !r.assignee_id || (r.assignee_id !== me.id && r.status === 'new'), method: 'POST', path: r => `/admin/support/tickets/${r.id}/claim`, done: 'tk.claimed' },
    { key: 'status', label: 'tk.change_status', perm: ['support.work'], when: r => r.status !== 'closed', method: 'POST', path: r => `/admin/support/tickets/${r.id}/status`, done: 'tk.status_saved',
      fields: [{ name: 'status', label: 'f.status', type: 'select', required: true, options: opts('tk.st.', ['in_progress', 'waiting_customer', 'escalated', 'resolved', 'closed']) }, { name: 'note', label: 'tk.note', type: 'textarea', maxLength: 2000, hint: 'tk.note_hint' }] },
    { key: 'priority', label: 'tk.change_priority', perm: ['support.work'], when: r => !['resolved', 'closed'].includes(r.status), method: 'PATCH', path: r => `/admin/support/tickets/${r.id}/priority`, done: 'tk.priority_saved',
      fields: [{ name: 'priority', label: 'tk.priority', type: 'select', required: true, options: opts('tk.pri.', PRIORITY), initial: r => r.priority }] },
    { key: 'refund', label: 'tk.refund', perm: ['support.refund.request'], when: r => !['resolved', 'closed'].includes(r.status), method: 'POST', path: r => `/admin/support/tickets/${r.id}/refund`, done: 'tk.refund_requested',
      fields: [{ name: 'amount', label: 'tk.refund_amount', type: 'number', required: true, min: 0.01, hint: 'tk.refund_hint' }, { name: 'reason', label: 'f.reason', type: 'text', required: true, minLength: 5, maxLength: 500 }] },
  ],
};

// ---------------- customers (CRM) ----------------
function CustomerDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { data, error, load } = useRecord(`/admin/crm/customers/${id}`);
  const [note, setNote] = useState(''); const [due, setDue] = useState(''); const [fnote, setFnote] = useState(''); const [err, setErr] = useState<unknown>(null);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const addNote = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/crm/customers/${id}/notes`, { body: note.trim() }); setNote(''); await load(); } catch (x) { setErr(x); } };
  const addFollow = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/crm/customers/${id}/followups`, { dueAt: new Date(due).toISOString(), note: fnote.trim() }); setDue(''); setFnote(''); await load(); } catch (x) { setErr(x); } };
  return (
    <div className="columns-2">
      <div>
        <Facts items={[['crm.orders', fmt(data.stats?.completed_orders, 'number')], ['crm.spent', fmt(data.stats?.total_spent, 'money')], ['crm.last_order', fmt(data.stats?.last_order_at, 'datetime')], ['crm.complaints', fmt(data.stats?.complaints_90d, 'number')], ['crm.consent', fmt(data.marketing_consent, 'bool')], ['f.status', data.status]]} />
        <p className="small">{(data.segments ?? []).map((s: string) => <span key={s} className="badge">{fmt(s, 'enum:seg.')}</span>)}</p>
        <Notice>{t('crm.logged')}</Notice>
        <h3>{t('crm.recent_orders')}</h3><ol className="timeline">{(data.orders ?? []).map((o: any) => <li key={o.id}><span dir="ltr">{o.order_no}</span> · {fmt(o.status, 'enum:ord.st.')} · {fmt(o.total, 'money')}</li>)}</ol>
      </div>
      <div>
        <ErrorBox error={err} />
        <h3>{t('crm.notes')}</h3><ol className="timeline">{(data.notes ?? []).map((n: any) => <li key={n.id}>{fmt(n.created_at, 'datetime')} · <span dir="auto">{n.body}</span></li>)}</ol>
        {can('crm.write') && <form onSubmit={addNote} className="row" aria-label={t('crm.add_note')}><input aria-label={t('crm.add_note')} value={note} onChange={e => setNote(e.target.value)} required maxLength={3000} /><button className="btn btn-small">{t('crm.add_note')}</button></form>}
        <h3>{t('crm.followups')}</h3><ol className="timeline">{(data.followups ?? []).map((f: any) => <li key={f.id}>{fmt(f.due_at, 'datetime')} · <span dir="auto">{f.note}</span>{f.status === 'done' ? ` · ${t('crm.done')}` : ''}</li>)}</ol>
        {can('crm.write') && <form onSubmit={addFollow} className="subform" aria-label={t('crm.add_followup')}>
          <Field label={t('crm.due')}><input type="datetime-local" value={due} onChange={e => setDue(e.target.value)} required /></Field>
          <Field label={t('crm.followup_note')}><input value={fnote} onChange={e => setFnote(e.target.value)} required minLength={3} maxLength={500} /></Field>
          <button className="btn btn-small">{t('crm.add_followup')}</button>
        </form>}
      </div>
    </div>
  );
}
export const customersConfig: ResourceConfig = {
  title: 'crm.title', intro: 'crm.intro', path: '/admin/crm/customers', rowKey: 'id', empty: 'crm.empty',
  filters: [{ name: 'segment', label: 'crm.segment', options: opts('seg.', SEGMENTS) }], search: { name: 'q', label: 'f.search' },
  columns: [{ key: 'full_name', label: 'f.name' }, { key: 'phone', label: 'f.phone', ltr: true }, { key: 'completed_orders', label: 'crm.orders', fmt: 'number' }, { key: 'total_spent', label: 'crm.spent', fmt: 'money' }, { key: 'last_order_at', label: 'crm.last_order', fmt: 'datetime' }, { key: 'segments', label: 'crm.segment', get: r => (r.segments ?? []).join(' · ') || null }],
  detail: row => <CustomerDetail id={row.id} />,
  actions: [{ key: 'points', label: 'crm.adjust_points', perm: ['promotions.manage'], method: 'POST', path: () => '/admin/promotions/loyalty/adjust', done: 'crm.points_adjusted',
    fields: [{ name: 'points', label: 'crm.points', type: 'number', required: true, min: -10000000, max: 10000000, hint: 'crm.points_hint' }, { name: 'note', label: 'f.reason', type: 'text', required: true, minLength: 5, maxLength: 300 }],
    body: (v, r) => ({ customerId: r.id, points: Math.trunc(Number(v.points)), note: String(v.note ?? '').trim() }) }],
};

// ---------------- dispatch (board, not a plain list) ----------------
export function DispatchPage() {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth();
  const [board, setBoard] = useState<any>(null); const [error, setError] = useState<unknown>(null);
  const [open, setOpen] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => { try { setBoard(await api('GET', '/admin/dispatch/board')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const manage = can('dispatch.manage');
  return (
    <Page title={t('dsp.title')} intro={t('dsp.intro')}>
      <ErrorBox error={error} />{msg && <Notice kind="ok">{msg}</Notice>}
      {!board && !error && <Loading />}
      {board && <div className="columns-2">
        <section className="card"><h2>{t('dsp.unassigned', { n: board.unassigned.length })}</h2>
          {board.unassigned.length === 0 ? <p className="muted">{t('dsp.none')}</p> : <ul className="list">{board.unassigned.map((o: any) => (
            <li key={o.id} data-order={o.id}><div className="approval-head"><strong dir="ltr">{o.order_no}</strong><span className="badge badge-muted">{fmt(o.status, 'enum:ord.st.')}</span><span className="muted small">{o.wilaya} · {fmt(o.created_at, 'datetime')}</span>
              {manage && <button className="btn btn-small" onClick={() => setOpen(open === o.id ? null : o.id)}>{t('dsp.assign')}</button>}</div>
              {open === o.id && <AssignForm orderId={o.id} drivers={board.drivers} onDone={async () => { setOpen(null); setMsg(t('dsp.assigned')); await load(); }} />}
            </li>))}</ul>}
        </section>
        <section className="card"><h2>{t('dsp.drivers')}</h2>
          {board.drivers.length === 0 ? <p className="muted">{t('dsp.no_drivers')}</p> : <table className="table"><thead><tr><th>{t('f.name')}</th><th>{t('drv.availability')}</th><th>{t('drv.active')}</th></tr></thead>
            <tbody>{board.drivers.map((d: any) => <tr key={d.user_id}><td>{d.full_name}</td><td>{fmt(d.availability, 'enum:avail.')}</td><td>{d.active}</td></tr>)}</tbody></table>}
        </section>
        <section className="card"><h2>{t('dsp.delayed', { n: board.delayed.length })}</h2>
          {board.delayed.length === 0 ? <p className="muted">{t('dsp.none')}</p> : <ul className="list">{board.delayed.map((d: any) => (
            <li key={d.assignment_id} data-assignment={d.assignment_id}><div className="approval-head"><strong dir="ltr">{d.order_no}</strong><span className="badge badge-warn">{fmt(d.status, 'enum:asg.')}</span><span className="small">{board.drivers.find((x: any) => x.user_id === d.driver_id)?.full_name ?? ''}</span>
              {manage && <button className="btn btn-small btn-danger-ghost" onClick={() => setOpen(open === d.assignment_id ? null : d.assignment_id)}>{t('dsp.unassign')}</button>}</div>
              {open === d.assignment_id && <CancelAssignment id={d.assignment_id} onDone={async () => { setOpen(null); setMsg(t('dsp.unassigned_done')); await load(); }} />}
            </li>))}</ul>}
        </section>
        <section className="card"><h2>{t('dsp.failed', { n: board.failed.length })}</h2>{board.failed.length === 0 ? <p className="muted">{t('dsp.none')}</p> : <><ul>{board.failed.map((d: any) => <li key={d.id} dir="ltr">{d.order_no}</li>)}</ul><p className="small muted">{t('dsp.failed_hint')}</p></>}</section>
      </div>}
    </Page>
  );
}
function CancelAssignment({ id, onDone }: { id: string; onDone: () => Promise<void> }) {
  const { t } = useI18n(); const [why, setWhy] = useState(''); const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => { e.preventDefault(); setError(null); try { await api('POST', `/admin/dispatch/assignments/${id}/cancel`, { reason: why.trim() }); await onDone(); } catch (x) { setError(x); } };
  return <form className="subform" onSubmit={submit} aria-label={t('dsp.unassign')}><ErrorBox error={error} /><Field label={t('f.reason')}><input value={why} onChange={e => setWhy(e.target.value)} required minLength={3} maxLength={500} /></Field><button className="btn btn-danger">{t('dsp.unassign')}</button></form>;
}
function AssignForm({ orderId, drivers, onDone }: { orderId: string; drivers: any[]; onDone: () => Promise<void> }) {
  const { t } = useI18n();
  const [sugg, setSugg] = useState<any[] | null>(null); const [driverId, setDriver] = useState(''); const [why, setWhy] = useState(''); const [error, setError] = useState<unknown>(null);
  useEffect(() => { api<any[]>('GET', `/admin/dispatch/orders/${orderId}/suggestions`).then(setSugg).catch(() => setSugg([])); }, [orderId]);
  const name = (id: string) => drivers.find(d => d.user_id === id)?.full_name ?? id.slice(0, 8);
  const best = sugg?.[0]?.driverId;
  const overriding = !!driverId && driverId !== best;
  const submit = async (e: FormEvent) => { e.preventDefault(); setError(null); try { await api('POST', `/admin/dispatch/orders/${orderId}/assign`, { driverId: driverId || undefined, reason: why.trim() || undefined }); await onDone(); } catch (x) { setError(x); } };
  return (
    <form className="subform" onSubmit={submit} aria-label={t('dsp.assign')}>
      <ErrorBox error={error} />
      {!sugg ? <Loading /> : sugg.length === 0 ? <Notice kind="warn">{t('dsp.no_suggestion')}</Notice> : <p className="small">{t('dsp.suggested', { name: name(sugg[0].driverId) })}</p>}
      <Field label={t('dsp.driver')} hint={t('dsp.driver_hint')}><select value={driverId} onChange={e => setDriver(e.target.value)}><option value="">{t('dsp.auto')}</option>{(sugg ?? []).map(s => <option key={s.driverId} value={s.driverId}>{name(s.driverId)}{s.zoneMatch ? ` · ${t('dsp.same_zone')}` : ''}{s.distanceKm !== null && s.distanceKm !== undefined ? ` · ${Number(s.distanceKm).toFixed(1)} km` : ''} · {t('dsp.active_n', { n: s.active })}</option>)}</select></Field>
      {overriding && <Field label={t('dsp.override_reason')} hint={t('dsp.override_hint')}><input value={why} onChange={e => setWhy(e.target.value)} required minLength={3} maxLength={500} /></Field>}
      <button className="btn btn-primary">{t('dsp.assign')}</button>
    </form>
  );
}

export const OrdersPage = () => <ResourcePage config={ordersConfig} />;
export const MerchantsPage = () => <ResourcePage config={merchantsConfig} />;
export const DriversPage = () => <ResourcePage config={driversConfig} />;
export const TicketsPage = () => <ResourcePage config={ticketsConfig} />;
export const CustomersPage = () => <ResourcePage config={customersConfig} />;
