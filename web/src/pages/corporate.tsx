import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { StaffFiles } from '../components/Files';
import { enumOf, FieldDef, FormFields, opts, Opt, ResourceConfig, ResourcePage, toBody, useFormat, useRecord } from '../components/Resource';

const CT_KIND = ['supplier', 'merchant', 'lease', 'service', 'partnership', 'other'];
const CT_ST = ['draft', 'pending_approval', 'active', 'terminated', 'rejected', 'expired'];
const AM_ST = ['pending', 'approved', 'rejected'];
const AS_ST = ['in_stock', 'assigned', 'in_maintenance', 'disposal_pending', 'disposed'];
const MAINT = ['preventive', 'repair'];
const DISPOSAL = ['sold', 'scrapped', 'lost', 'donated'];
const POL_CAT = ['conduct', 'security', 'finance', 'hr', 'operations', 'safety', 'privacy', 'other'];
const POL_ST = ['draft', 'pending_approval', 'published', 'superseded', 'rejected'];
const RISK_CAT = ['operational', 'financial', 'legal', 'security', 'reputation', 'safety', 'strategic', 'other'];
const RISK_ST = ['open', 'accepted', 'closed'];
const TR_ST = ['open', 'done'];
const ENG_ST = ['planned', 'fieldwork', 'reporting', 'closed'];
const SEVERITY = ['low', 'medium', 'high', 'critical'];
const FIND_ST = ['open', 'closed', 'accepted'];
const ACT_ST = ['open', 'done', 'verified', 'reopened'];
const SCALE = ['1', '2', '3', '4', '5'];
const reason5 = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 5, maxLength: 500 };
const note3 = { name: 'note', label: 'cor.note', type: 'text' as const, required: true, minLength: 3, maxLength: 1000 };
const raw = (value: string, l: string): Opt => ({ value, l, raw: true });
const scale: Opt[] = SCALE.map(s => raw(s, s));

/** Colleagues for owner / auditee pickers (id and name only, any staff account may read it). */
function useDirectory() {
  const [people, setPeople] = useState<Opt[]>([]);
  useEffect(() => { api<any[]>('GET', '/staff/directory').then(r => setPeople(r.map(p => raw(p.id, p.full_name)))).catch(() => setPeople([])); }, []);
  return people;
}
const nameIn = (list: Opt[], id: unknown) => (id ? list.find(o => o.value === id)?.l ?? null : null);

/** A small inline form for one action inside a details panel. */
function InlineAction({ label, fields, send, onDone, danger }: { label: string; fields: FieldDef[]; send: (body: Record<string, unknown>) => Promise<unknown>; onDone: () => Promise<void> | void; danger?: boolean }) {
  const { t } = useI18n(); const [open, setOpen] = useState(false); const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries(fields.filter(f => f.initial).map(f => [f.name, f.initial!(null)]))); const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await send(toBody(fields, v)); setV({}); setOpen(false); await onDone(); } catch (x) { setErr(x); } };
  if (!open) return <button className={danger ? 'btn btn-small btn-danger-ghost' : 'btn btn-small'} onClick={() => setOpen(true)}>{t(label)}</button>;
  return <form className="subform" onSubmit={submit} aria-label={t(label)}><ErrorBox error={err} /><FormFields fields={fields} values={v} set={(n, x) => setV(o => ({ ...o, [n]: x }))} /><div className="row"><button className={danger ? 'btn btn-danger' : 'btn btn-primary'}>{t(label)}</button><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</button></div></form>;
}

// ---------------- contracts ----------------
function ContractDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/contracts/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <div className="columns-2">
    <div><h3>{t('ct.versions')}</h3><ol className="timeline">{(data.versions ?? []).map((v: any) => <li key={v.version_no}>v{v.version_no} · {fmt(v.created_at, 'date')} · <span dir="auto">{v.summary}</span>{v.end_date ? ` · ${t('ct.end')} ${fmt(v.end_date, 'date')}` : ''}{v.value ? ` · ${fmt(v.value, 'money')}` : ''}{v.document_ref ? ` · ${v.document_ref}` : ''}</li>)}</ol></div>
    <div><h3>{t('ct.amendments')}</h3>{(data.amendments ?? []).length === 0 ? <p className="muted small">{t('ct.no_amendments')}</p> : <ol className="timeline">{data.amendments.map((a: any) => <li key={a.id}>{fmt(a.created_at, 'date')} · {fmt(a.status, enumOf('ct.am.', AM_ST))} · <span dir="auto">{a.summary}</span></li>)}</ol>}
      {data.terminated_reason && <p className="small"><strong>{t('ct.terminated_reason')}:</strong> {data.terminated_reason}</p>}</div>
    <div className="wide"><ContractClauses id={id} draft={data.status === 'draft'} /></div>
    <div className="wide"><StaffFiles purpose="contract_document" entityId={id} writePerm="contracts.manage" title="files.contract_docs" /></div>
  </div>;
}
/** The clauses copied into this contract, in order. Approved library wording can be added or removed while the contract is a draft. */
function ContractClauses({ id, draft }: { id: string; draft: boolean }) {
  const { t } = useI18n(); const { can } = useAuth();
  const [rows, setRows] = useState<any[] | null>(null); const [lib, setLib] = useState<any[]>([]); const [pick, setPick] = useState(''); const [err, setErr] = useState<unknown>(null);
  const edit = draft && can('contracts.manage');
  const load = useCallback(async () => { try { setRows(await api('GET', `/admin/contracts/${id}/clauses`)); } catch (x) { setErr(x); } }, [id]);
  useEffect(() => { load(); if (edit) api<any[]>('GET', '/admin/contract-clauses?approved=true').then(setLib).catch(() => setLib([])); }, [load, edit]);
  const run = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); setPick(''); await load(); } catch (x) { setErr(x); } };
  const offered = lib.filter(c => !(rows ?? []).some(r => r.clause_id === c.id));
  return <section data-clauses><h3>{t('cl.in_contract')}</h3><ErrorBox error={err} />
    {!rows ? <Loading /> : rows.length === 0 ? <p className="muted small">{t('cl.none_in_contract')}</p> : <ol className="list">{rows.map(r => <li key={r.clause_id} data-clause={r.clause_id}>
      <strong>{r.title}</strong> <span className="muted small" dir="ltr">{r.code} · v{r.version_no}</span>
      <div className="policy-body small" dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{r.body}</div>
      {edit && <button className="btn btn-small btn-ghost" onClick={() => run(() => api('POST', `/admin/contracts/${id}/clauses/${r.clause_id}/remove`))}>{t('cl.remove')}</button>}</li>)}</ol>}
    {edit && <form className="row" onSubmit={e => { e.preventDefault(); run(() => api('POST', `/admin/contracts/${id}/clauses`, { clauseId: pick })); }} aria-label={t('cl.add')}>
      <Field label={t('cl.add')}><select value={pick} onChange={e => setPick(e.target.value)} required><option value="">—</option>{offered.map(c => <option key={c.id} value={c.id}>{`${c.title} (${c.language}, v${c.approved_version})`}</option>)}</select></Field>
      <button className="btn btn-small">{t('cl.add')}</button></form>}
    {!draft && <p className="small muted">{t('cl.frozen_contract')}</p>}
  </section>;
}
const CL_CAT = ['payment', 'liability', 'confidentiality', 'termination', 'data_protection', 'dispute', 'delivery', 'other'];
function ClauseDetail({ id }: { id: string }) {
  const fmt = useFormat(); const { data, error } = useRecord(`/admin/contract-clauses/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <ol className="list">{(data.versions ?? []).map((v: any) => <li key={v.version_no} data-version={v.version_no}><strong>v{v.version_no}</strong> · {fmt(v.status, enumOf('cl.st.', ['draft', 'approved', 'superseded']))}{v.approved_at ? ` · ${fmt(v.approved_at, 'date')}` : ''}
    <div className="policy-body small" dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{v.body}</div></li>)}</ol>;
}
const clausesConfig: ResourceConfig = {
  title: 'cl.title', intro: 'cl.intro', path: '/admin/contract-clauses', rowKey: 'id', empty: 'cl.empty', embedded: true,
  filters: [{ name: 'language', label: 'common.language', options: ['dz', 'ar', 'fr', 'en'].map(l => ({ value: l, l: `lang.${l}` })) }],
  columns: [{ key: 'code', label: 'cl.code', ltr: true }, { key: 'title', label: 'ct.title_f' }, { key: 'category', label: 'cl.category', fmt: enumOf('cl.cat.', CL_CAT) }, { key: 'language', label: 'common.language', fmt: enumOf('lang.', ['dz', 'ar', 'fr', 'en']) },
    { key: 'approved_version', label: 'cl.approved_version', get: r => (r.approved_version ? `v${r.approved_version}` : null) }, { key: 'draft_version', label: 'cl.draft_version', get: r => (r.draft_version ? `v${r.draft_version}` : null) }, { key: 'active', label: 'cl.active', fmt: 'bool' }],
  detail: row => <ClauseDetail id={row.id} />,
  create: { label: 'cl.create', perm: ['contracts.manage'], path: '/admin/contract-clauses', done: 'cl.created',
    fields: [{ name: 'code', label: 'cl.code', type: 'text', required: true, minLength: 2, maxLength: 41, ltr: true, hint: 'cl.code_hint' }, { name: 'title', label: 'ct.title_f', type: 'text', required: true, minLength: 3, maxLength: 150 },
      { name: 'category', label: 'cl.category', type: 'select', required: true, options: opts('cl.cat.', CL_CAT) }, { name: 'language', label: 'common.language', type: 'select', required: true, options: ['dz', 'ar', 'fr', 'en'].map(l => ({ value: l, l: `lang.${l}` })) },
      { name: 'body', label: 'cl.body', type: 'textarea', required: true, minLength: 20, maxLength: 20000 }] },
  actions: [
    { key: 'draft', label: 'cl.new_wording', perm: ['contracts.manage'], method: 'POST', path: r => `/admin/contract-clauses/${r.id}/draft`, done: 'cl.drafted', fields: [{ name: 'body', label: 'cl.body', type: 'textarea', required: true, minLength: 20, maxLength: 20000, initial: r => r.approved_body ?? '' }] },
    { key: 'approve', label: 'cl.approve', perm: ['contracts.approve'], when: r => !!r.draft_version, method: 'POST', path: r => `/admin/contract-clauses/${r.id}/approve`, done: 'cl.approved' },
    { key: 'retire', label: 'cl.retire', perm: ['contracts.manage'], when: r => r.active, method: 'POST', path: r => `/admin/contract-clauses/${r.id}/active`, body: () => ({ active: false }), done: 'cl.retired' },
    { key: 'restore', label: 'cl.restore', perm: ['contracts.manage'], when: r => !r.active, method: 'POST', path: r => `/admin/contract-clauses/${r.id}/active`, body: () => ({ active: true }), done: 'cl.restored' },
  ],
};
const contractColumns = (people: Opt[]) => [{ key: 'contract_no', label: 'ct.no', ltr: true }, { key: 'title', label: 'ct.title_f' }, { key: 'kind', label: 'ct.kind', fmt: enumOf('ct.kind.', CT_KIND) }, { key: 'counterparty', label: 'ct.counterparty' }, { key: 'owner', label: 'cor.owner', get: (r: any) => nameIn(people, r.owner_id) },
  { key: 'end_date', label: 'ct.end', fmt: 'date' as const }, { key: 'value', label: 'ct.value', fmt: 'money' as const }, { key: 'effective_status', label: 'f.status', fmt: enumOf('ct.st.', CT_ST) }, { key: 'renewal_notice_due', label: 'ct.notice_due', fmt: 'bool' as const }];
const contractsConfig = (people: Opt[]): ResourceConfig => ({
  title: 'ct.title', intro: 'ct.intro', path: '/admin/contracts', rowKey: 'id', empty: 'ct.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('ct.st.', ['draft', 'pending_approval', 'active', 'terminated', 'rejected']) }, { name: 'kind', label: 'ct.kind', options: opts('ct.kind.', CT_KIND) }],
  columns: contractColumns(people), detail: row => <ContractDetail id={row.id} />,
  create: { label: 'ct.create', perm: ['contracts.manage'], path: '/admin/contracts', done: 'ct.created',
    fields: [{ name: 'title', label: 'ct.title_f', type: 'text', required: true, minLength: 3, maxLength: 200 }, { name: 'kind', label: 'ct.kind', type: 'select', required: true, options: opts('ct.kind.', CT_KIND) }, { name: 'counterparty', label: 'ct.counterparty', type: 'text', required: true, minLength: 2, maxLength: 200 },
      { name: 'startDate', label: 'ct.start', type: 'date', required: true }, { name: 'endDate', label: 'ct.end', type: 'date' }, { name: 'renewalNoticeDays', label: 'ct.notice_days', type: 'number', min: 0, max: 730, hint: 'ct.notice_hint' }, { name: 'value', label: 'ct.value', type: 'number', min: 0 },
      ...(people.length ? [{ name: 'ownerId', label: 'cor.owner', type: 'select' as const, options: people }] : []), { name: 'confidential', label: 'ct.confidential', type: 'checkbox' }, { name: 'summary', label: 'ct.summary', type: 'textarea', required: true, minLength: 5, maxLength: 2000 }, { name: 'documentRef', label: 'ct.document_ref', type: 'text', maxLength: 300, hint: 'ct.document_hint' }] },
  actions: [
    { key: 'submit', label: 'ct.submit', perm: ['contracts.manage'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/contracts/${r.id}/submit`, done: 'ct.submitted' },
    { key: 'amend', label: 'ct.amend', perm: ['contracts.manage'], when: r => r.status === 'active', method: 'POST', path: r => `/admin/contracts/${r.id}/amendments`, done: 'ct.amend_requested',
      fields: [{ name: 'newEndDate', label: 'ct.new_end', type: 'date' }, { name: 'newValue', label: 'ct.new_value', type: 'number', min: 0 }, { name: 'summary', label: 'ct.summary', type: 'textarea', required: true, minLength: 5, maxLength: 2000 }, { name: 'documentRef', label: 'ct.document_ref', type: 'text', maxLength: 300 }] },
    { key: 'terminate', label: 'ct.terminate', perm: ['contracts.approve'], when: r => r.status === 'active', method: 'POST', path: r => `/admin/contracts/${r.id}/terminate`, fields: [reason5], done: 'ct.terminated', danger: true },
  ],
});
const expiringContracts = (people: Opt[]): ResourceConfig => ({ title: 'ct.expiring', intro: 'ct.expiring_intro', path: '/admin/contracts/expiring', rowKey: 'id', empty: 'ct.expiring_empty', embedded: true, columns: [...contractColumns(people), { key: 'days_left', label: 'ct.days_left', fmt: 'number' }] });

// ---------------- assets ----------------
function AssetDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/assets/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <div className="columns-2">
    <div><h3>{t('as.custody')}</h3>{(data.assignments ?? []).length === 0 ? <p className="muted small">{t('as.never_assigned')}</p> : <ol className="timeline">{data.assignments.map((a: any) => <li key={a.id}>{a.full_name} · {fmt(a.assigned_at, 'date')} ({a.condition_out}){a.returned_at ? ` → ${fmt(a.returned_at, 'date')} (${a.condition_in})` : ` · ${t('as.still_held')}`}</li>)}</ol>}</div>
    <div><h3>{t('as.maintenance')}</h3>{(data.maintenance ?? []).length === 0 ? <p className="muted small">{t('as.no_maintenance')}</p> : <ol className="timeline">{data.maintenance.map((m: any) => <li key={m.id}>{fmt(m.opened_at, 'date')} · {fmt(m.kind, enumOf('as.mk.', MAINT))} · {m.description}{m.closed_at ? ` · ${t('as.closed_on')} ${fmt(m.closed_at, 'date')}${m.cost ? ` · ${fmt(m.cost, 'money')}` : ''}` : ''}{m.next_due_on ? ` · ${t('as.next_due')} ${fmt(m.next_due_on, 'date')}` : ''}</li>)}</ol>}</div>
  </div>;
}
const assetsConfig = (cats: Opt[], holders: Opt[]): ResourceConfig => ({
  title: 'as.title', intro: 'as.intro', path: '/admin/assets', rowKey: 'id', empty: 'as.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('as.st.', AS_ST) }, ...(cats.length ? [{ name: 'categoryId', label: 'as.category', options: cats }] : [])],
  columns: [{ key: 'asset_no', label: 'as.no', ltr: true }, { key: 'name', label: 'f.name' }, { key: 'category', label: 'as.category', get: r => nameIn(cats, r.category_id) }, { key: 'serial_no', label: 'as.serial', ltr: true }, { key: 'status', label: 'f.status', fmt: enumOf('as.st.', AS_ST) }, { key: 'held_by', label: 'as.held_by' }, { key: 'acquisition_cost', label: 'as.cost', fmt: 'money' }],
  detail: row => <AssetDetail id={row.id} />,
  create: { label: 'as.create', perm: ['assets.manage'], path: '/admin/assets', done: 'as.created',
    fields: [{ name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 200 }, { name: 'categoryId', label: 'as.category', type: 'select', required: true, options: cats }, { name: 'serialNo', label: 'as.serial', type: 'text', maxLength: 100, ltr: true }, { name: 'acquisitionDate', label: 'as.acquired', type: 'date', required: true }, { name: 'acquisitionCost', label: 'as.cost', type: 'number', required: true, min: 0 }] },
  actions: [
    { key: 'assign', label: 'as.assign', perm: ['assets.manage'], when: r => r.status === 'in_stock', method: 'POST', path: r => `/admin/assets/${r.id}/assign`, done: 'as.assigned', fields: [{ name: 'employeeId', label: 'as.to', type: 'select', required: true, options: holders }, { name: 'conditionOut', label: 'as.condition', type: 'text', required: true, minLength: 2, maxLength: 300 }] },
    { key: 'return', label: 'as.return', perm: ['assets.manage'], when: r => r.status === 'assigned', method: 'POST', path: r => `/admin/assets/${r.id}/return`, done: 'as.returned', fields: [{ name: 'conditionIn', label: 'as.condition', type: 'text', required: true, minLength: 2, maxLength: 300 }] },
    { key: 'maint', label: 'as.send_maintenance', perm: ['assets.manage'], when: r => r.status === 'in_stock', method: 'POST', path: r => `/admin/assets/${r.id}/maintenance`, done: 'as.in_maintenance', fields: [{ name: 'kind', label: 'as.maint_kind', type: 'select', required: true, options: opts('as.mk.', MAINT) }, { name: 'description', label: 'as.maint_what', type: 'text', required: true, minLength: 3, maxLength: 500 }] },
    { key: 'maint_close', label: 'as.maint_done', perm: ['assets.manage'], when: r => r.status === 'in_maintenance', method: 'POST', path: r => `/admin/assets/${r.id}/maintenance/close`, done: 'as.maint_closed', fields: [{ name: 'cost', label: 'as.maint_cost', type: 'number', min: 0 }, { name: 'nextDueOn', label: 'as.next_due', type: 'date' }] },
    { key: 'dispose', label: 'as.dispose', perm: ['assets.dispose.request'], when: r => r.status === 'in_stock', method: 'POST', path: r => `/admin/assets/${r.id}/disposal`, done: 'as.disposal_requested', danger: true,
      fields: [{ name: 'kind', label: 'as.disposal_kind', type: 'select', required: true, options: opts('as.dk.', DISPOSAL) }, reason5, { name: 'proceeds', label: 'as.proceeds', type: 'number', min: 0 }] },
  ],
});
const categoriesConfig: ResourceConfig = {
  title: 'as.categories', path: '/admin/assets/categories', rowKey: 'id', empty: 'as.no_categories', embedded: true, columns: [{ key: 'code', label: 'acc.code', ltr: true }, { key: 'name', label: 'f.name' }],
  create: { label: 'as.category_create', perm: ['assets.manage'], path: '/admin/assets/categories', done: 'as.category_created', fields: [{ name: 'code', label: 'acc.code', type: 'text', required: true, maxLength: 30, ltr: true }, { name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 120 }] },
};
const maintenanceDue: ResourceConfig = { title: 'as.due', path: '/admin/assets/maintenance-due', rowKey: 'id', empty: 'as.due_empty', embedded: true, columns: [{ key: 'asset_no', label: 'as.no', ltr: true }, { key: 'name', label: 'f.name' }, { key: 'next_due_on', label: 'as.next_due', fmt: 'date' }, { key: 'days_left', label: 'ct.days_left', fmt: 'number' }] };

export function ContractsAssetsPage() {
  const { t } = useI18n(); const { can } = useAuth(); const people = useDirectory();
  const [cats, setCats] = useState<Opt[]>([]); const [holders, setHolders] = useState<Opt[]>([]);
  useEffect(() => { if (can('assets.read')) api<any[]>('GET', '/admin/assets/categories').then(r => setCats(r.map(c => raw(c.id, c.name)))).catch(() => setCats([])); if (can('assets.manage')) api<any[]>('GET', '/admin/assets/holders').then(r => setHolders(r.map(h => raw(h.id, `${h.full_name} (${h.employee_no})`)))).catch(() => setHolders([])); }, [can]);
  const c = useMemo(() => ({ contracts: contractsConfig(people), expiring: expiringContracts(people), assets: assetsConfig(cats, holders) }), [people, cats, holders]);
  const tabs: { key: string; title: string; body: () => ReactNode }[] = [];
  if (can('contracts.read')) tabs.push({ key: 'contracts', title: t('ct.title'), body: () => <ResourcePage config={c.contracts} /> }, { key: 'expiring', title: t('ct.expiring'), body: () => <ResourcePage config={c.expiring} /> }, { key: 'clauses', title: t('cl.title'), body: () => <ResourcePage config={clausesConfig} /> });
  if (can('assets.read')) tabs.push({ key: 'assets', title: t('as.title'), body: () => <ResourcePage config={c.assets} /> }, { key: 'due', title: t('as.due'), body: () => <ResourcePage config={maintenanceDue} /> }, { key: 'categories', title: t('as.categories'), body: () => <ResourcePage config={categoriesConfig} /> });
  return <Page title={t('ca.title')} intro={t('ca.intro')}><Tabs label={t('ca.title')} tabs={tabs} /></Page>;
}

// ---------------- policies ----------------
function PolicyDetail({ id, reload }: { id: string; reload: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { data, error, load } = useRecord(`/admin/governance/policies/${id}`);
  const [cov, setCov] = useState<any>(null); const [err, setErr] = useState<unknown>(null);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const versions: any[] = data.versions ?? []; const draft = versions.find(v => v.status === 'draft'); const manage = can('governance.manage');
  const done = async () => { await load(); await reload(); };
  return <div>
    <ErrorBox error={err} />
    <PolicyAudience id={id} audience={data.audience ?? []} departments={manage ? data.departments ?? null : null} onDone={done} />
    <ol className="timeline">{versions.map(v => <li key={v.version_no}>v{v.version_no} · {fmt(v.status, enumOf('pol.st.', POL_ST))}{v.published_at ? ` · ${fmt(v.published_at, 'date')}` : ''} · <span dir="auto">{v.summary}</span></li>)}</ol>
    <div className="row">
      {manage && draft && <InlineAction label="pol.edit_draft" fields={[{ name: 'summary', label: 'pol.summary', type: 'text', minLength: 3, maxLength: 500, initial: () => draft.summary }, { name: 'body', label: 'pol.body', type: 'textarea', minLength: 20, maxLength: 60000, initial: () => draft.body }]} send={b => api('POST', `/admin/governance/policies/${id}/draft`, b)} onDone={done} />}
      {manage && draft && <button className="btn btn-small" onClick={async () => { setErr(null); try { await api('POST', `/admin/governance/policies/${id}/submit`); await done(); } catch (x) { setErr(x); } }}>{t('pol.submit')}</button>}
      {manage && !draft && !versions.some(v => v.status === 'pending_approval') && <InlineAction label="pol.new_version" fields={[{ name: 'summary', label: 'pol.summary', type: 'text', required: true, minLength: 3, maxLength: 500 }, { name: 'body', label: 'pol.body', type: 'textarea', required: true, minLength: 20, maxLength: 60000 }]} send={b => api('POST', `/admin/governance/policies/${id}/versions`, b)} onDone={done} />}
      {data.current_version && <button className="btn btn-small btn-ghost" onClick={async () => { setErr(null); try { setCov(await api('GET', `/admin/governance/policies/${id}/coverage`)); } catch (x) { setErr(x); } }}>{t('pol.coverage')}</button>}
    </div>
    {cov && <div data-coverage><p>{t('pol.coverage_n', { a: cov.acknowledged, n: cov.required })}</p>{cov.missing.length > 0 && <p className="small">{t('pol.missing')}: {cov.missing.map((m: any) => m.name).join(t('common.list_sep'))}</p>}</div>}
  </div>;
}
/** Who must acknowledge: everyone, or the staff of the departments named here. Changing it needs a reason; the server checks the permission. */
function PolicyAudience({ id, audience, departments, onDone }: { id: string; audience: { id: string; name: string }[]; departments: { id: string; name: string }[] | null; onDone: () => Promise<void> }) {
  const { t } = useI18n(); const [edit, setEdit] = useState(false); const [sel, setSel] = useState<string[]>(audience.map(a => a.id)); const [why, setWhy] = useState(''); const [err, setErr] = useState<unknown>(null);
  const save = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('PUT', `/admin/governance/policies/${id}/audience`, { departmentIds: sel, reason: why.trim() }); setEdit(false); setWhy(''); await onDone(); } catch (x) { setErr(x); } };
  return <div data-audience><p className="small"><strong>{t('pol.audience')}:</strong> {audience.length ? audience.map(a => a.name).join(t('common.list_sep')) : t('pol.audience_all')}</p>
    {departments && !edit && <button className="btn btn-small btn-ghost" onClick={() => { setSel(audience.map(a => a.id)); setEdit(true); }}>{t('pol.audience_change')}</button>}
    {departments && edit && <form className="subform" onSubmit={save} aria-label={t('pol.audience_change')}><ErrorBox error={err} />
      <p className="small muted">{t('pol.audience_hint')}</p>
      {departments.length === 0 ? <Notice kind="warn">{t('pol.no_departments')}</Notice> : departments.map(d => <label key={d.id} className="check"><input type="checkbox" checked={sel.includes(d.id)} onChange={e => setSel(o => (e.target.checked ? [...o, d.id] : o.filter(x => x !== d.id)))} /> {d.name}</label>)}
      <Field label={t('f.reason')}><input value={why} onChange={e => setWhy(e.target.value)} required minLength={5} maxLength={300} /></Field>
      <div className="row"><button className="btn btn-primary">{t('common.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setEdit(false)}>{t('common.cancel')}</button></div></form>}
  </div>;
}
const policiesConfig = (people: Opt[]): ResourceConfig => ({
  title: 'pol.title', path: '/admin/governance/policies', rowKey: 'id', empty: 'pol.empty', embedded: true,
  columns: [{ key: 'policy_no', label: 'pol.no', ltr: true }, { key: 'title', label: 'ct.title_f' }, { key: 'category', label: 'pol.category', fmt: enumOf('pol.cat.', POL_CAT) }, { key: 'mandatory', label: 'pol.mandatory', fmt: 'bool' }, { key: 'current_version', label: 'pol.version', get: r => (r.current_version ? `v${r.current_version}` : null) }],
  detail: (row, reload) => <PolicyDetail id={row.id} reload={reload} />,
  create: { label: 'pol.create', perm: ['governance.manage'], path: '/admin/governance/policies', done: 'pol.created',
    fields: [{ name: 'title', label: 'ct.title_f', type: 'text', required: true, minLength: 3, maxLength: 200 }, { name: 'category', label: 'pol.category', type: 'select', required: true, options: opts('pol.cat.', POL_CAT) }, ...(people.length ? [{ name: 'ownerId', label: 'cor.owner', type: 'select' as const, options: people }] : []),
      { name: 'mandatory', label: 'pol.mandatory_f', type: 'checkbox' }, { name: 'summary', label: 'pol.summary', type: 'text', required: true, minLength: 3, maxLength: 500 }, { name: 'body', label: 'pol.body', type: 'textarea', required: true, minLength: 20, maxLength: 60000 }] },
});

/** Policies the signed-in person still has to read and acknowledge. Shown on the account page; no governance permission needed. */
export function MyPolicies() {
  const { t } = useI18n(); const fmt = useFormat();
  const [rows, setRows] = useState<any[] | null>(null); const [open, setOpen] = useState<any>(null); const [err, setErr] = useState<unknown>(null); const [done, setDone] = useState<string | null>(null);
  const load = useCallback(async () => { try { setRows(await api('GET', '/admin/governance/policies/pending-for-me')); } catch { setRows([]); } }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows || (rows.length === 0 && !done)) return null;
  const read = async (id: string) => { setErr(null); try { setOpen(await api('GET', `/admin/governance/policies/${id}/read`)); } catch (x) { setErr(x); } };
  const ack = async () => { setErr(null); try { await api('POST', `/admin/governance/policies/${open.id}/acknowledge`); setDone(open.title); setOpen(null); await load(); } catch (x) { setErr(x); } };
  return <section className="card"><h2>{t('pol.to_read')}</h2><ErrorBox error={err} />{done && <Notice kind="ok">{t('pol.acknowledged', { title: done })}</Notice>}
    <ul className="list">{rows.map(p => <li key={p.id} data-policy={p.id}><div className="approval-head"><strong>{p.title}</strong><span className="muted small" dir="ltr">{p.policy_no} · v{p.version}</span><button className="btn btn-small" onClick={() => read(p.id)}>{t('pol.read')}</button></div>
      {open?.id === p.id && <div className="subform"><p className="small muted" dir="auto">{open.summary}</p><div className="policy-body" dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{open.body}</div>
        <p className="small muted">{t('pol.published')} {fmt(open.published_at, 'date')}</p><button className="btn btn-primary" onClick={ack}>{t('pol.acknowledge')}</button></div>}</li>)}</ul>
  </section>;
}

// ---------------- risks ----------------
function RiskDetail({ id, people, reload }: { id: string; people: Opt[]; reload: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { profile } = useAuth(); const { data, error, load } = useRecord(`/admin/risks/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const done = async () => { await load(); await reload(); };
  return <div className="columns-2">
    <div><p dir="auto">{data.description}</p><h3>{t('rk.reviews')}</h3><ol className="timeline">{(data.reviews ?? []).map((r: any, n: number) => <li key={n}>{fmt(r.created_at, 'date')} · {r.likelihood}×{r.impact} = {r.likelihood * r.impact}{r.note ? <span className="muted"> · {r.note}</span> : null}</li>)}</ol></div>
    <div><h3>{t('rk.treatments')}</h3>{(data.treatments ?? []).length === 0 ? <p className="muted small">{t('rk.no_treatments')}</p> : <ul className="list">{data.treatments.map((tr: any) => <li key={tr.id} data-treatment={tr.id}>
      <div>{tr.action} · {nameIn(people, tr.owner_id) ?? '—'} · {fmt(tr.due_on, 'date')} · {fmt(tr.status, enumOf('rk.tr.', TR_ST))}{tr.completion_note ? ` · ${tr.completion_note}` : ''}</div>
      {tr.status === 'open' && tr.owner_id === profile?.id && can('risks.manage') && <InlineAction label="rk.complete" fields={[note3]} send={b => api('POST', `/admin/risks/treatments/${tr.id}/complete`, b)} onDone={done} />}</li>)}</ul>}
      {can('risks.manage') && data.status !== 'closed' && <InlineAction label="rk.add_treatment" fields={[{ name: 'action', label: 'rk.action', type: 'text', required: true, minLength: 5, maxLength: 500 }, { name: 'ownerId', label: 'cor.owner', type: 'select', required: true, options: people }, { name: 'dueOn', label: 'cor.due', type: 'date', required: true }]} send={b => api('POST', `/admin/risks/${id}/treatments`, b)} onDone={done} />}</div>
  </div>;
}
const risksConfig = (people: Opt[]): ResourceConfig => ({
  title: 'rk.title', intro: 'rk.intro', path: '/admin/risks', rowKey: 'id', empty: 'rk.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('rk.st.', RISK_ST) }, { name: 'category', label: 'pol.category', options: opts('rk.cat.', RISK_CAT) }],
  columns: [{ key: 'risk_no', label: 'rk.no', ltr: true }, { key: 'title', label: 'ct.title_f' }, { key: 'category', label: 'pol.category', fmt: enumOf('rk.cat.', RISK_CAT) }, { key: 'owner', label: 'cor.owner', get: r => nameIn(people, r.owner_id) }, { key: 'score', label: 'rk.score', get: r => `${r.likelihood}×${r.impact} = ${r.score}` }, { key: 'high', label: 'rk.high', fmt: 'bool' }, { key: 'status', label: 'f.status', fmt: enumOf('rk.st.', RISK_ST) }],
  detail: (row, reload) => <RiskDetail id={row.id} people={people} reload={reload} />,
  create: { label: 'rk.create', perm: ['risks.manage'], path: '/admin/risks', done: 'rk.created',
    fields: [{ name: 'title', label: 'ct.title_f', type: 'text', required: true, minLength: 3, maxLength: 200 }, { name: 'category', label: 'pol.category', type: 'select', required: true, options: opts('rk.cat.', RISK_CAT) }, ...(people.length ? [{ name: 'ownerId', label: 'cor.owner', type: 'select' as const, options: people }] : []),
      { name: 'likelihood', label: 'rk.likelihood', type: 'select', required: true, options: scale, hint: 'rk.scale_hint' }, { name: 'impact', label: 'rk.impact', type: 'select', required: true, options: scale }, { name: 'description', label: 'rk.description', type: 'textarea', maxLength: 2000 }],
    body: v => ({ ...toBody([{ name: 'title', label: '', type: 'text' }, { name: 'category', label: '', type: 'select' }, { name: 'ownerId', label: '', type: 'select' }, { name: 'description', label: '', type: 'text' }], v), likelihood: Number(v.likelihood), impact: Number(v.impact) }) },
  actions: [
    { key: 'reassess', label: 'rk.reassess', perm: ['risks.manage'], when: r => r.status !== 'closed', method: 'POST', path: r => `/admin/risks/${r.id}/reassess`, done: 'rk.reassessed',
      fields: [{ name: 'likelihood', label: 'rk.likelihood', type: 'select', required: true, options: scale, initial: r => String(r.likelihood) }, { name: 'impact', label: 'rk.impact', type: 'select', required: true, options: scale, initial: r => String(r.impact) }, { ...note3, minLength: 5 }],
      body: v => ({ likelihood: Number(v.likelihood), impact: Number(v.impact), note: String(v.note ?? '').trim() }) },
    { key: 'accept', label: 'rk.accept', perm: ['risks.manage'], when: r => r.status === 'open', method: 'POST', path: r => `/admin/risks/${r.id}/accept`, fields: [reason5], done: 'rk.accept_requested' },
    { key: 'close', label: 'rk.close', perm: ['risks.manage'], when: r => r.status !== 'closed', method: 'POST', path: r => `/admin/risks/${r.id}/close`, fields: [reason5], done: 'rk.closed', danger: true },
  ],
});
function Heatmap() {
  const { t } = useI18n(); const { data, error } = useRecord('/admin/risks/heatmap');
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const cell = (l: number, i: number) => data.cells.find((c: any) => c.likelihood === l && c.impact === i);
  return <div className="embedded"><p className="small muted">{t('rk.heat_hint')}</p><table className="table heatmap"><thead><tr><th>{t('rk.likelihood')} \ {t('rk.impact')}</th>{SCALE.map(i => <th key={i}>{i}</th>)}</tr></thead>
    <tbody>{[...SCALE].reverse().map(l => <tr key={l}><th>{l}</th>{SCALE.map(i => { const c = cell(Number(l), Number(i)); return <td key={i} data-cell={`${l}-${i}`} title={c ? c.risks.join(', ') : ''}>{c ? c.n : ''}</td>; })}</tr>)}</tbody></table></div>;
}
const overdueTreatments: ResourceConfig = { title: 'rk.overdue', path: '/admin/risks/overdue-treatments', rowKey: 'id', empty: 'rk.overdue_empty', embedded: true, columns: [{ key: 'risk_no', label: 'rk.no', ltr: true }, { key: 'title', label: 'ct.title_f' }, { key: 'action', label: 'rk.action' }, { key: 'due_on', label: 'cor.due', fmt: 'date' }, { key: 'days_late', label: 'cor.days_late', fmt: 'number' }] };

// ---------------- internal audit ----------------
function Finding({ f, people, reload }: { f: any; people: Opt[]; reload: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const manage = can('ia.manage');
  return <li data-finding={f.id}>
    <div className="approval-head"><strong dir="ltr">{f.finding_no}</strong> <strong>{f.title}</strong><span className="badge badge-warn">{fmt(f.severity, enumOf('ia.sev.', SEVERITY))}</span><span className="badge badge-muted">{fmt(f.status, enumOf('ia.fst.', FIND_ST))}</span><span className="small muted">{t('ia.auditee')}: {nameIn(people, f.auditee_id) ?? '—'}</span></div>
    <p dir="auto" className="small">{f.description}</p>{f.management_response && <p className="small"><strong>{t('ia.response')}:</strong> <span dir="auto">{f.management_response}</span></p>}
    <ul>{(f.actions ?? []).map((a: any) => <li key={a.id} data-action={a.id}>{a.action} · {nameIn(people, a.owner_id) ?? '—'} · {fmt(a.due_on, 'date')} · {fmt(a.status, enumOf('ia.ast.', ACT_ST))}{a.done_note ? ` · ${a.done_note}` : ''}
      {manage && a.status === 'done' && <InlineAction label="ia.verify" fields={[{ name: 'accept', label: 'ia.evidence_ok', type: 'checkbox' }, note3]} send={b => api('POST', `/admin/internal-audit/actions/${a.id}/verify`, b)} onDone={reload} />}</li>)}</ul>
    {manage && f.status === 'open' && <div className="row">
      <InlineAction label="ia.add_action" fields={[{ name: 'action', label: 'rk.action', type: 'text', required: true, minLength: 5, maxLength: 500 }, { name: 'ownerId', label: 'cor.owner', type: 'select', required: true, options: people }, { name: 'dueOn', label: 'cor.due', type: 'date', required: true }]} send={b => api('POST', `/admin/internal-audit/findings/${f.id}/actions`, b)} onDone={reload} />
      <InlineAction label="ia.close_finding" fields={[]} send={() => api('POST', `/admin/internal-audit/findings/${f.id}/close`)} onDone={reload} />
      <InlineAction label="ia.accept" fields={[reason5]} send={b => api('POST', `/admin/internal-audit/findings/${f.id}/accept`, b)} onDone={reload} />
    </div>}
  </li>;
}
function EngagementDetail({ id, people, reload }: { id: string; people: Opt[]; reload: () => Promise<void> }) {
  const { t } = useI18n(); const { can } = useAuth(); const { data, error, load } = useRecord(`/admin/internal-audit/engagements/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const done = async () => { await load(); await reload(); };
  return <div><p dir="auto">{data.scope}</p><h3>{t('ia.findings')}</h3>{(data.findings ?? []).length === 0 ? <p className="muted small">{t('ia.no_findings')}</p> : <ul className="list">{data.findings.map((f: any) => <Finding key={f.id} f={f} people={people} reload={done} />)}</ul>}
    {can('ia.manage') && ['fieldwork', 'reporting'].includes(data.status) && <InlineAction label="ia.raise" fields={[{ name: 'title', label: 'ct.title_f', type: 'text', required: true, minLength: 3, maxLength: 200 }, { name: 'severity', label: 'ia.severity', type: 'select', required: true, options: opts('ia.sev.', SEVERITY) }, { name: 'auditeeId', label: 'ia.auditee', type: 'select', required: true, options: people }, { name: 'description', label: 'rk.description', type: 'textarea', required: true, minLength: 10, maxLength: 4000 }]} send={b => api('POST', `/admin/internal-audit/engagements/${id}/findings`, b)} onDone={done} />}
  </div>;
}
const engagementsConfig = (people: Opt[]): ResourceConfig => ({
  title: 'ia.engagements', intro: 'ia.intro', path: '/admin/internal-audit/engagements', rowKey: 'id', empty: 'ia.empty', embedded: true,
  columns: [{ key: 'ref_no', label: 'ia.ref', ltr: true }, { key: 'title', label: 'ct.title_f' }, { key: 'lead', label: 'ia.lead', get: r => nameIn(people, r.lead_id) }, { key: 'status', label: 'f.status', fmt: enumOf('ia.st.', ENG_ST) }, { key: 'planned_start', label: 'ia.start', fmt: 'date' }, { key: 'planned_end', label: 'ia.end', fmt: 'date' }, { key: 'open_findings', label: 'ia.open_findings', fmt: 'number' }],
  detail: (row, reload) => <EngagementDetail id={row.id} people={people} reload={reload} />,
  create: { label: 'ia.create', perm: ['ia.manage'], path: '/admin/internal-audit/engagements', done: 'ia.created',
    fields: [{ name: 'title', label: 'ct.title_f', type: 'text', required: true, minLength: 3, maxLength: 200 }, { name: 'scope', label: 'ia.scope', type: 'textarea', required: true, minLength: 5, maxLength: 2000 }, ...(people.length ? [{ name: 'leadId', label: 'ia.lead', type: 'select' as const, options: people }] : []), { name: 'plannedStart', label: 'ia.start', type: 'date', required: true }, { name: 'plannedEnd', label: 'ia.end', type: 'date', required: true }] },
  actions: [{ key: 'advance', label: 'ia.advance', perm: ['ia.manage'], when: r => r.status !== 'closed', method: 'POST', path: r => `/admin/internal-audit/engagements/${r.id}/advance`, done: 'ia.advanced' }],
});
const overdueActions: ResourceConfig = { title: 'ia.overdue', path: '/admin/internal-audit/overdue-actions', rowKey: 'id', empty: 'ia.overdue_empty', embedded: true, columns: [{ key: 'ref_no', label: 'ia.ref', ltr: true }, { key: 'finding_no', label: 'ia.finding', ltr: true }, { key: 'severity', label: 'ia.severity', fmt: enumOf('ia.sev.', SEVERITY) }, { key: 'action', label: 'rk.action' }, { key: 'due_on', label: 'cor.due', fmt: 'date' }, { key: 'days_late', label: 'cor.days_late', fmt: 'number' }] };

/** Audit findings to answer and corrective actions to do, for the signed-in person. Shown on the account page when there are any. */
export function MyAuditWork() {
  const { t } = useI18n(); const fmt = useFormat();
  const [data, setData] = useState<{ findings: any[]; actions: any[] } | null>(null);
  const load = useCallback(async () => { try { setData(await api('GET', '/admin/internal-audit/mine')); } catch { setData({ findings: [], actions: [] }); } }, []);
  useEffect(() => { load(); }, [load]);
  if (!data || (data.findings.length === 0 && data.actions.length === 0)) return null;
  return <section className="card"><h2>{t('ia.mine')}</h2>
    {data.findings.length > 0 && <><h3>{t('ia.to_answer')}</h3><ul className="list">{data.findings.map(f => <li key={f.id} data-my-finding={f.id}><div><strong dir="ltr">{f.ref_no} · {f.finding_no}</strong> {f.title} <span className="badge badge-warn">{fmt(f.severity, enumOf('ia.sev.', SEVERITY))}</span></div><p className="small" dir="auto">{f.description}</p>
      {f.management_response ? <p className="small"><strong>{t('ia.response')}:</strong> {f.management_response}</p> : <InlineAction label="ia.respond" fields={[{ name: 'response', label: 'ia.response', type: 'textarea', required: true, minLength: 5, maxLength: 2000 }]} send={b => api('POST', `/admin/internal-audit/findings/${f.id}/respond`, b)} onDone={load} />}</li>)}</ul></>}
    {data.actions.length > 0 && <><h3>{t('ia.to_do')}</h3><ul className="list">{data.actions.map(a => <li key={a.id} data-my-action={a.id}><div>{a.action} · {t('cor.due')} {fmt(a.due_on, 'date')} · {fmt(a.status, enumOf('ia.ast.', ACT_ST))}</div>
      <InlineAction label="ia.complete" fields={[{ ...note3, label: 'ia.evidence' }]} send={b => api('POST', `/admin/internal-audit/actions/${a.id}/complete`, b)} onDone={load} /></li>)}</ul></>}
  </section>;
}

export function GovernancePage() {
  const { t } = useI18n(); const { can } = useAuth(); const people = useDirectory();
  const c = useMemo(() => ({ policies: policiesConfig(people), risks: risksConfig(people), engagements: engagementsConfig(people) }), [people]);
  const tabs: { key: string; title: string; body: () => ReactNode }[] = [];
  if (can('governance.read')) tabs.push({ key: 'policies', title: t('pol.title'), body: () => <ResourcePage config={c.policies} /> });
  if (can('risks.read')) tabs.push({ key: 'risks', title: t('rk.title'), body: () => <ResourcePage config={c.risks} /> }, { key: 'heatmap', title: t('rk.heatmap'), body: () => <Heatmap /> }, { key: 'treatments', title: t('rk.overdue'), body: () => <ResourcePage config={overdueTreatments} /> });
  if (can('ia.read')) tabs.push({ key: 'audit', title: t('ia.engagements'), body: () => <ResourcePage config={c.engagements} /> }, { key: 'ia_overdue', title: t('ia.overdue'), body: () => <ResourcePage config={overdueActions} /> });
  return <Page title={t('gov.title')} intro={t('gov.intro')}><Tabs label={t('gov.title')} tabs={tabs} /></Page>;
}
