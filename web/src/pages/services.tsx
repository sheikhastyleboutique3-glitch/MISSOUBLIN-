import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { enumOf, Facts, opts, Opt, ResourceConfig, ResourcePage, useFormat, useRecord } from '../components/Resource';

const IT_KIND = ['incident', 'request'];
const IT_CAT = ['access', 'hardware', 'software', 'network', 'security', 'other'];
const IT_PRI = ['critical', 'high', 'medium', 'low'];
const IT_ST = ['new', 'assigned', 'in_progress', 'pending_requester', 'resolved', 'closed', 'cancelled'];
const IT_EV = ['created', 'comment', 'internal_note', 'status', 'assigned', 'priority', 'linked'];
const CH_KIND = ['standard', 'normal', 'emergency'];
const PRB_ST = ['open', 'known_error', 'resolved', 'closed'];
const PRB_EV = ['created', 'status', 'linked', 'workaround', 'root_cause', 'owner', 'note'];
const CH_RISK = ['low', 'medium', 'high'];
const CH_ST = ['draft', 'pending_approval', 'approved', 'rejected', 'implementing', 'completed', 'failed', 'cancelled'];
const PROMO_KIND = ['percent', 'fixed'];
const PROMO_ST = ['draft', 'pending_approval', 'active', 'paused', 'rejected', 'expired', 'scheduled'];
const JOB_KIND = ['interval', 'daily'];
const RUN_ST = ['ok', 'error'];
const FINAL = new Set(['resolved', 'closed', 'cancelled']);
const reason5 = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 5, maxLength: 500 };
const raw = (value: string, l: string): Opt => ({ value, l, raw: true });

// ---------------- IT service desk ----------------
function TicketDetail({ id, reload }: { id: string; reload: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { data, error, load } = useRecord(`/admin/it/tickets/${id}`);
  const [body, setBody] = useState(''); const [internal, setInternal] = useState(false); const [err, setErr] = useState<unknown>(null); const [problem, setProblem] = useState<any>(null);
  useEffect(() => { if (can('it.read')) api('GET', `/admin/it/tickets/${id}/problem`).then(setProblem).catch(() => setProblem(null)); }, [id, can]);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/it/tickets/${id}/comments`, { body: body.trim(), ...(internal ? { internal: true } : {}) }); setBody(''); setInternal(false); await load(); await reload(); } catch (x) { setErr(x); } };
  return <div className="columns-2">
    <div>{problem && <Notice kind={problem.workaround ? 'warn' : 'info'}><span data-problem><strong dir="ltr">{problem.problem_no}</strong> · {problem.title} · {fmt(problem.status, enumOf('prb.st.', PRB_ST))}{problem.workaround ? <><br /><strong>{t('prb.workaround')}:</strong> <span dir="auto">{problem.workaround}</span></> : null}</span></Notice>}
      <p dir="auto">{data.description}</p>{data.resolution && <p><strong>{t('it.resolution')}:</strong> <span dir="auto">{data.resolution}</span></p>}
      <Facts items={[['it.response_due', fmt(data.response_due, 'datetime')], ['it.resolve_due', fmt(data.resolve_due, 'datetime')], ['it.first_response', fmt(data.first_response_at, 'datetime')]]} />
      {!FINAL.has(data.status) && <form className="subform" onSubmit={send} aria-label={t('it.reply')}><ErrorBox error={err} />
        <Field label={t('it.reply')}><textarea value={body} onChange={e => setBody(e.target.value)} required minLength={2} maxLength={4000} rows={3} /></Field>
        {can('it.agent') && <label className="check"><input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} /> {t('tk.internal_note')}</label>}
        <button className="btn btn-primary">{t('tk.send')}</button></form>}</div>
    <div><h3>{t('ord.history')}</h3><ol className="timeline">{(data.events ?? []).map((e: any, n: number) => <li key={n}>{fmt(e.created_at, 'datetime')} · {fmt(e.kind, enumOf('it.ev.', IT_EV))}{e.to_value ? ` → ${e.to_value}` : ''}{e.body ? <span dir="auto"> · {e.body}</span> : null}</li>)}</ol></div>
  </div>;
}
export const ticketsConfig = (people: Opt[], agent: boolean): ResourceConfig => ({
  title: 'it.tickets', intro: agent ? 'it.tickets_intro_agent' : 'it.tickets_intro', path: '/admin/it/tickets', rowKey: 'id', empty: 'it.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('it.st.', IT_ST) }, ...(agent ? [{ name: 'mine', label: 'it.assigned_to_me', options: [{ value: 'true', l: 'common.yes' }] }, { name: 'breached', label: 'it.breached', options: [{ value: 'true', l: 'common.yes' }] }] : [])],
  columns: [{ key: 'ticket_no', label: 'tk.no', ltr: true }, { key: 'title', label: 'tk.subject' }, { key: 'kind', label: 'it.kind', fmt: enumOf('it.kind.', IT_KIND) }, { key: 'category', label: 'tk.category', fmt: enumOf('it.cat.', IT_CAT) }, { key: 'priority', label: 'tk.priority', fmt: enumOf('it.pri.', IT_PRI) },
    { key: 'status', label: 'f.status', fmt: enumOf('it.st.', IT_ST) }, { key: 'assignee', label: 'it.assignee', get: r => (r.assignee_id ? people.find(p => p.value === r.assignee_id)?.l ?? null : null) }, { key: 'late', label: 'it.late', fmt: 'bool', get: r => !!(r.response_breached || r.resolve_breached) }],
  detail: (row, reload) => <TicketDetail id={row.id} reload={reload} />,
  create: { label: 'it.create', perm: [], path: '/admin/it/tickets', done: 'it.created',
    fields: [{ name: 'kind', label: 'it.kind', type: 'select', required: true, options: opts('it.kind.', IT_KIND) }, { name: 'category', label: 'tk.category', type: 'select', required: true, options: opts('it.cat.', IT_CAT) }, { name: 'title', label: 'tk.subject', type: 'text', required: true, minLength: 5, maxLength: 200 },
      { name: 'description', label: 'it.description', type: 'textarea', required: true, minLength: 10, maxLength: 4000 }, { name: 'priority', label: 'tk.priority', type: 'select', options: opts('it.pri.', IT_PRI), hint: 'it.priority_hint' }] },
  actions: [
    { key: 'assign', label: 'it.assign', perm: ['it.agent'], when: r => !FINAL.has(r.status), method: 'POST', path: r => `/admin/it/tickets/${r.id}/assign`, done: 'it.assigned', fields: [{ name: 'assigneeId', label: 'it.assignee', type: 'select', required: true, options: people, hint: 'it.assignee_hint' }] },
    { key: 'start', label: 'it.start', perm: ['it.agent'], when: r => ['assigned', 'pending_requester'].includes(r.status), method: 'POST', path: r => `/admin/it/tickets/${r.id}/start`, done: 'it.started' },
    { key: 'ask', label: 'it.ask', perm: ['it.agent'], when: r => ['assigned', 'in_progress'].includes(r.status), method: 'POST', path: r => `/admin/it/tickets/${r.id}/ask`, done: 'it.asked', fields: [{ name: 'question', label: 'it.question', type: 'textarea', required: true, minLength: 5, maxLength: 2000 }] },
    { key: 'priority', label: 'tk.change_priority', perm: ['it.agent'], when: r => !FINAL.has(r.status), method: 'POST', path: r => `/admin/it/tickets/${r.id}/priority`, done: 'tk.priority_saved', fields: [{ name: 'priority', label: 'tk.priority', type: 'select', required: true, options: opts('it.pri.', IT_PRI), initial: r => r.priority }, reason5] },
    { key: 'resolve', label: 'it.resolve', perm: ['it.agent'], when: r => ['assigned', 'in_progress', 'pending_requester'].includes(r.status), method: 'POST', path: r => `/admin/it/tickets/${r.id}/resolve`, done: 'it.resolved', fields: [{ name: 'resolution', label: 'it.resolution', type: 'textarea', required: true, minLength: 10, maxLength: 4000 }] },
    { key: 'close', label: 'it.confirm_close', when: (r, me) => r.status === 'resolved' && r.requester_id === me.id, method: 'POST', path: r => `/admin/it/tickets/${r.id}/close`, done: 'it.closed' },
    { key: 'reopen', label: 'it.reopen', when: (r, me) => r.status === 'resolved' && r.requester_id === me.id, method: 'POST', path: r => `/admin/it/tickets/${r.id}/reopen`, done: 'it.reopened', fields: [reason5] },
    { key: 'cancel', label: 'it.cancel', when: (r, me) => !FINAL.has(r.status) && r.requester_id === me.id, method: 'POST', path: r => `/admin/it/tickets/${r.id}/cancel`, done: 'it.cancelled', fields: [reason5], danger: true },
  ],
});
function ItSummary() {
  const { t } = useI18n(); const fmt = useFormat(); const s = useRecord('/admin/it/tickets/summary'); const tg = useRecord<any[]>('/admin/it/targets'); const { can } = useAuth();
  const [v, setV] = useState<Record<string, string>>({ priority: 'high' }); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  const save = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', '/admin/it/targets', { priority: v.priority, responseMinutes: Number(v.responseMinutes), resolveMinutes: Number(v.resolveMinutes) }); setOk(true); await tg.load(); } catch (x) { setErr(x); } };
  return <div className="embedded">
    <ErrorBox error={s.error} />{s.data && <Facts items={[['it.s.open', fmt(s.data.open, 'number')], ['it.s.unassigned', fmt(s.data.unassigned_new, 'number')], ['it.s.past_resolve', fmt(s.data.open_past_resolve_due, 'number')], ['it.s.no_response', fmt(s.data.open_without_response_past_due, 'number')], ['it.s.no_target', fmt(s.data.without_target, 'number')],
      ['it.s.avg_resolve', s.data.avg_resolve_minutes_elapsed === null || s.data.avg_resolve_minutes_elapsed === undefined ? t('rep.not_measurable') : t('it.minutes', { n: s.data.avg_resolve_minutes_elapsed })]]} />}
    <h3>{t('it.targets')}</h3><p className="small muted">{t('it.targets_hint')}</p><ErrorBox error={tg.error} />
    {tg.data && (tg.data.length === 0 ? <Notice kind="warn">{t('it.no_targets')}</Notice> : <table className="table"><thead><tr><th>{t('tk.priority')}</th><th>{t('it.response_min')}</th><th>{t('it.resolve_min')}</th></tr></thead><tbody>{tg.data.map(x => <tr key={x.priority} data-target={x.priority}><td>{fmt(x.priority, enumOf('it.pri.', IT_PRI))}</td><td>{x.response_minutes}</td><td>{x.resolve_minutes}</td></tr>)}</tbody></table>)}
    {can('it.sla.manage') && <form className="grid-form" onSubmit={save} aria-label={t('it.set_target')}><ErrorBox error={err} />{ok && <Notice kind="ok">{t('it.target_saved')}</Notice>}
      <Field label={t('tk.priority')}><select value={v.priority} onChange={e => setV(o => ({ ...o, priority: e.target.value }))}>{opts('it.pri.', IT_PRI).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select></Field>
      <Field label={t('it.response_min')}><input type="number" min={1} max={525600} value={v.responseMinutes ?? ''} onChange={e => setV(o => ({ ...o, responseMinutes: e.target.value }))} required /></Field>
      <Field label={t('it.resolve_min')}><input type="number" min={1} max={525600} value={v.resolveMinutes ?? ''} onChange={e => setV(o => ({ ...o, resolveMinutes: e.target.value }))} required /></Field>
      <button className="btn btn-primary">{t('it.set_target')}</button></form>}
  </div>;
}
function ProblemDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/it/problems/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <div className="columns-2">
    <div><p dir="auto">{data.description}</p>
      {data.workaround && <p><strong>{t('prb.workaround')}:</strong> <span dir="auto">{data.workaround}</span></p>}
      {data.root_cause && <p><strong>{t('prb.root_cause')}:</strong> <span dir="auto">{data.root_cause}</span></p>}
      <h3>{t('prb.incidents')}</h3>{(data.incidents ?? []).length === 0 ? <p className="muted small">{t('prb.no_incidents')}</p> :
        <ul className="list">{data.incidents.map((i: any) => <li key={i.id} data-incident={i.id}><span dir="ltr">{i.ticket_no}</span> · {i.title} · {fmt(i.status, enumOf('it.st.', IT_ST))}</li>)}</ul>}</div>
    <div><h3>{t('ord.history')}</h3><ol className="timeline">{(data.events ?? []).map((e: any, n: number) => <li key={n}>{fmt(e.created_at, 'datetime')} · {fmt(e.kind, enumOf('prb.ev.', PRB_EV))}{e.body ? <span dir="auto"> · {e.body}</span> : null}</li>)}</ol></div>
  </div>;
}
export const problemsConfig = (incidents: Opt[]): ResourceConfig => ({
  title: 'prb.title', intro: 'prb.intro', path: '/admin/it/problems', rowKey: 'id', empty: 'prb.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('prb.st.', PRB_ST) }],
  columns: [{ key: 'problem_no', label: 'tk.no', ltr: true }, { key: 'title', label: 'tk.subject' }, { key: 'priority', label: 'tk.priority', fmt: enumOf('it.pri.', IT_PRI) }, { key: 'status', label: 'f.status', fmt: enumOf('prb.st.', PRB_ST) }, { key: 'incidents', label: 'prb.incidents' }, { key: 'open_incidents', label: 'prb.open_incidents' }],
  detail: row => <ProblemDetail id={row.id} />,
  create: { label: 'prb.create', perm: ['it.agent'], path: '/admin/it/problems', done: 'prb.created',
    fields: [{ name: 'title', label: 'tk.subject', type: 'text', required: true, minLength: 5, maxLength: 200 }, { name: 'priority', label: 'tk.priority', type: 'select', required: true, options: opts('it.pri.', IT_PRI) }, { name: 'description', label: 'it.description', type: 'textarea', required: true, minLength: 10, maxLength: 4000 }] },
  actions: [
    { key: 'link', label: 'prb.link', perm: ['it.agent'], when: r => r.status !== 'closed', method: 'POST', path: r => `/admin/it/problems/${r.id}/link`, done: 'prb.linked', fields: [{ name: 'ticketId', label: 'prb.incident', type: 'select', required: true, options: incidents }] },
    { key: 'known', label: 'prb.known_error', perm: ['it.agent'], when: r => ['open', 'known_error'].includes(r.status), method: 'POST', path: r => `/admin/it/problems/${r.id}/known-error`, done: 'prb.known_saved', fields: [{ name: 'workaround', label: 'prb.workaround', type: 'textarea', required: true, minLength: 10, maxLength: 4000 }] },
    { key: 'resolve', label: 'prb.resolve', perm: ['it.agent'], when: r => ['open', 'known_error'].includes(r.status), method: 'POST', path: r => `/admin/it/problems/${r.id}/resolve`, done: 'prb.resolved', fields: [{ name: 'rootCause', label: 'prb.root_cause', type: 'textarea', required: true, minLength: 10, maxLength: 4000, hint: 'prb.root_cause_hint' }] },
    { key: 'close', label: 'prb.close', perm: ['it.agent'], when: r => r.status === 'resolved', method: 'POST', path: r => `/admin/it/problems/${r.id}/close`, done: 'prb.closed' },
  ],
});

const changesConfig: ResourceConfig = {
  title: 'ch.title', intro: 'ch.intro', path: '/admin/it/changes', rowKey: 'id', empty: 'ch.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('ch.st.', CH_ST) }],
  columns: [{ key: 'change_no', label: 'tk.no', ltr: true }, { key: 'title', label: 'tk.subject' }, { key: 'kind', label: 'it.kind', fmt: enumOf('ch.kind.', CH_KIND) }, { key: 'risk_level', label: 'ch.risk', fmt: enumOf('ch.risk.', CH_RISK) }, { key: 'status', label: 'f.status', fmt: enumOf('ch.st.', CH_ST) }, { key: 'window_start', label: 'ch.window_start', fmt: 'datetime' }, { key: 'window_end', label: 'ch.window_end', fmt: 'datetime' }],
  create: { label: 'ch.create', perm: ['it.change.manage'], path: '/admin/it/changes', done: 'ch.created',
    fields: [{ name: 'title', label: 'tk.subject', type: 'text', required: true, minLength: 5, maxLength: 200 }, { name: 'kind', label: 'it.kind', type: 'select', required: true, options: opts('ch.kind.', CH_KIND), hint: 'ch.kind_hint' }, { name: 'riskLevel', label: 'ch.risk', type: 'select', required: true, options: opts('ch.risk.', CH_RISK) },
      { name: 'windowStart', label: 'ch.window_start', type: 'datetime', required: true }, { name: 'windowEnd', label: 'ch.window_end', type: 'datetime', required: true }, { name: 'description', label: 'it.description', type: 'textarea', required: true, minLength: 10, maxLength: 4000 },
      { name: 'plan', label: 'ch.plan', type: 'textarea', required: true, minLength: 10, maxLength: 4000 }, { name: 'rollbackPlan', label: 'ch.rollback', type: 'textarea', required: true, minLength: 10, maxLength: 4000 }] },
  actions: [
    { key: 'submit', label: 'ct.submit', perm: ['it.change.manage'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/it/changes/${r.id}/submit`, done: 'ct.submitted' },
    { key: 'start', label: 'ch.start', perm: ['it.change.manage'], when: r => r.status === 'approved', method: 'POST', path: r => `/admin/it/changes/${r.id}/start`, done: 'ch.started' },
    { key: 'finish', label: 'ch.finish', perm: ['it.change.manage'], when: r => r.status === 'implementing', method: 'POST', path: r => `/admin/it/changes/${r.id}/finish`, done: 'ch.finished', fields: [{ name: 'success', label: 'ch.success', type: 'checkbox' }, { name: 'note', label: 'cor.note', type: 'text', required: true, minLength: 5, maxLength: 2000 }] },
    { key: 'review', label: 'ch.review', perm: ['it.change.approve'], when: r => r.kind === 'emergency' && ['completed', 'failed'].includes(r.status) && !r.reviewed_at, method: 'POST', path: r => `/admin/it/changes/${r.id}/review`, done: 'ch.reviewed', fields: [{ name: 'note', label: 'cor.note', type: 'text', required: true, minLength: 3, maxLength: 1000 }] },
    { key: 'cancel', label: 'it.cancel', perm: ['it.change.manage'], when: r => ['draft', 'pending_approval', 'approved'].includes(r.status), method: 'POST', path: r => `/admin/it/changes/${r.id}/cancel`, fields: [reason5], done: 'ch.cancelled', danger: true },
  ],
};
export function ItPage() {
  const { t } = useI18n(); const { can } = useAuth(); const [people, setPeople] = useState<Opt[]>([]);
  useEffect(() => { api<any[]>('GET', '/staff/directory').then(r => setPeople(r.map(p => raw(p.id, p.full_name)))).catch(() => setPeople([])); }, []);
  const agent = can('it.agent'); const tickets = useMemo(() => ticketsConfig(people, agent), [people, agent]);
  const [incidents, setIncidents] = useState<Opt[]>([]);
  useEffect(() => { if (agent) api<any[]>('GET', '/admin/it/tickets').then(r => setIncidents(r.filter(x => x.kind === 'incident').map(x => raw(x.id, `${x.ticket_no} · ${x.title}`)))).catch(() => setIncidents([])); }, [agent]);
  const problems = useMemo(() => problemsConfig(incidents), [incidents]);
  const tabs: { key: string; title: string; body: () => ReactNode }[] = [{ key: 'tickets', title: t('it.tickets'), body: () => <ResourcePage config={tickets} /> }];
  if (can('it.read')) tabs.push({ key: 'summary', title: t('it.summary'), body: () => <ItSummary /> }, { key: 'problems', title: t('prb.title'), body: () => <ResourcePage config={problems} /> }, { key: 'changes', title: t('ch.title'), body: () => <ResourcePage config={changesConfig} /> });
  return <Page title={t('it.title')} intro={t('it.intro')}><Tabs label={t('it.title')} tabs={tabs} /></Page>;
}

// ---------------- coupons ----------------
function PromoDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/promotions/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <div><Facts items={[['pr2.used', `${data.used_count ?? 0}${data.max_uses ? ` / ${data.max_uses}` : ''}`], ['pr2.total_discount', fmt(data.total_discount, 'money')], ['pr2.min_subtotal', fmt(data.min_subtotal, 'money')], ['pr2.max_discount', fmt(data.max_discount, 'money')], ['pr2.per_customer', data.per_customer_limit]]} />
    <h3>{t('pr2.redemptions')}</h3>{(data.redemptions ?? []).length === 0 ? <p className="muted small">{t('pr2.no_redemptions')}</p> : <table className="table"><tbody>{data.redemptions.map((r: any) => <tr key={r.order_id}><td dir="ltr">{r.order_no}</td><td>{fmt(r.discount, 'money')}</td><td>{fmt(r.created_at, 'datetime')}</td></tr>)}</tbody></table>}</div>;
}
export const promosConfig = (merchants: Opt[]): ResourceConfig => ({
  title: 'pr2.title', intro: 'pr2.intro', path: '/admin/promotions', rowKey: 'id', empty: 'pr2.empty', embedded: true,
  columns: [{ key: 'code', label: 'pr2.code', ltr: true }, { key: 'title', label: 'ct.title_f' }, { key: 'value', label: 'pr2.value', get: r => (r.kind === 'percent' ? `${r.value}%` : `${r.value} DZD`) }, { key: 'starts_at', label: 'pr2.starts', fmt: 'datetime' }, { key: 'ends_at', label: 'pr2.ends', fmt: 'datetime' },
    { key: 'used', label: 'pr2.used', get: r => `${r.used_count ?? 0}${r.max_uses ? ` / ${r.max_uses}` : ''}` }, { key: 'effective_status', label: 'f.status', fmt: enumOf('pr2.st.', PROMO_ST) }],
  detail: row => <PromoDetail id={row.id} />,
  create: { label: 'pr2.create', perm: ['promotions.manage'], path: '/admin/promotions', done: 'pr2.created',
    fields: [{ name: 'code', label: 'pr2.code', type: 'text', required: true, maxLength: 30, ltr: true, hint: 'pr2.code_hint' }, { name: 'title', label: 'ct.title_f', type: 'text', required: true, minLength: 3, maxLength: 200 }, { name: 'kind', label: 'pr2.kind', type: 'select', required: true, options: opts('pr2.kind.', PROMO_KIND) },
      { name: 'value', label: 'pr2.value', type: 'number', required: true, min: 0.01, hint: 'pr2.value_hint' }, { name: 'maxDiscount', label: 'pr2.max_discount', type: 'number', min: 0.01 }, { name: 'minSubtotal', label: 'pr2.min_subtotal', type: 'number', min: 0 },
      { name: 'startsAt', label: 'pr2.starts', type: 'datetime', required: true }, { name: 'endsAt', label: 'pr2.ends', type: 'datetime', required: true }, { name: 'maxUses', label: 'pr2.max_uses', type: 'number', min: 1 }, { name: 'perCustomerLimit', label: 'pr2.per_customer', type: 'number', min: 1, max: 1000 },
      ...(merchants.length ? [{ name: 'merchantId', label: 'pr2.merchant', type: 'select' as const, options: merchants, hint: 'pr2.merchant_hint' }] : [])] },
  actions: [
    { key: 'submit', label: 'ct.submit', perm: ['promotions.manage'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/promotions/${r.id}/submit`, done: 'pr2.submitted' },
    { key: 'pause', label: 'pr2.pause', perm: ['promotions.manage'], when: r => r.status === 'active', method: 'POST', path: r => `/admin/promotions/${r.id}/pause`, done: 'pr2.paused' },
    { key: 'resume', label: 'pr2.resume', perm: ['promotions.manage'], when: r => r.status === 'paused', method: 'POST', path: r => `/admin/promotions/${r.id}/resume`, done: 'pr2.resumed' },
  ],
});
export function PromotionsPage() {
  const { t } = useI18n(); const { can } = useAuth(); const [merchants, setMerchants] = useState<Opt[]>([]);
  useEffect(() => { if (can('merchants.read')) api<any[]>('GET', '/admin/merchants?status=approved').then(r => setMerchants(r.map(m => raw(m.id, m.name)))).catch(() => setMerchants([])); }, [can]);
  const c = useMemo(() => promosConfig(merchants), [merchants]);
  return <Page title={t('pr2.title')} intro={t('pr2.page_intro')}><ResourcePage config={c} /><p className="small muted">{t('pr2.loyalty_note')}</p></Page>;
}

// ---------------- scheduler ----------------
export const jobsConfig: ResourceConfig = {
  title: 'job.title', intro: 'job.intro', path: '/admin/workflow/jobs', rowKey: 'key', empty: 'job.empty', embedded: true,
  columns: [{ key: 'title', label: 'ct.title_f' }, { key: 'enabled', label: 'job.enabled', fmt: 'bool' }, { key: 'schedule', label: 'job.schedule', get: r => (r.schedule_kind === 'daily' ? `${r.daily_at}` : `${r.interval_minutes} min`) }, { key: 'next_run_at', label: 'job.next', fmt: 'datetime' }, { key: 'last_run_at', label: 'job.last', fmt: 'datetime' },
    { key: 'last_status', label: 'job.last_status', fmt: enumOf('job.st.', RUN_ST) }, { key: 'consecutive_failures', label: 'job.failures', fmt: 'number' }],
  actions: [
    { key: 'run', label: 'job.run', perm: ['workflow.manage'], method: 'POST', path: r => `/admin/workflow/jobs/${r.key}/run`, done: 'job.ran' },
    { key: 'config', label: 'job.configure', perm: ['workflow.manage'], method: 'POST', path: r => `/admin/workflow/jobs/${r.key}/config`, done: 'job.saved',
      fields: [{ name: 'enabled', label: 'job.enabled', type: 'checkbox', initial: r => !!r.enabled }, { name: 'kind', label: 'job.kind', type: 'select', required: true, options: opts('job.kind.', JOB_KIND), initial: r => r.schedule_kind },
        { name: 'intervalMinutes', label: 'job.every', type: 'number', min: 5, max: 10080, initial: r => (r.interval_minutes ? String(r.interval_minutes) : ''), hint: 'job.every_hint' }, { name: 'dailyAt', label: 'job.at', type: 'time', initial: r => r.daily_at ?? '', hint: 'job.at_hint' }],
      body: v => jobBody(v) },
  ],
};
/** Sends only the schedule that matches the chosen kind: the server refuses both at once. */
export function jobBody(v: Record<string, any>) {
  return { enabled: !!v.enabled, ...(v.kind === 'daily' ? (v.dailyAt ? { dailyAt: String(v.dailyAt).slice(0, 5) } : {}) : (v.intervalMinutes !== '' && v.intervalMinutes !== undefined ? { intervalMinutes: Number(v.intervalMinutes) } : {})) };
}
const runsConfig: ResourceConfig = {
  title: 'job.runs', path: '/admin/workflow/runs', rowKey: 'id', empty: 'job.no_runs', embedded: true,
  columns: [{ key: 'job_key', label: 'job.key', ltr: true }, { key: 'trigger', label: 'job.trigger' }, { key: 'started_at', label: 'job.started', fmt: 'datetime' }, { key: 'status', label: 'f.status', fmt: enumOf('job.st.', RUN_ST) }, { key: 'error', label: 'job.error' }],
};
export function SchedulerPage() {
  const { t } = useI18n();
  return <Page title={t('job.title')} intro={t('job.intro')}><Tabs label={t('job.title')} tabs={[{ key: 'jobs', title: t('job.jobs'), body: () => <ResourcePage config={jobsConfig} /> }, { key: 'runs', title: t('job.runs'), body: () => <ResourcePage config={runsConfig} /> }]} /></Page>;
}
