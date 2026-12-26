import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { StaffFiles } from '../components/Files';
import { enumOf, Facts, FieldDef, FormFields, opts, Opt, ResourceConfig, ResourcePage, toBody, useFormat, useRecord } from '../components/Resource';

const EMP_ST = ['onboarding', 'active', 'terminated'];
const CONTRACT_TYPES = ['permanent', 'fixed_term', 'internship', 'part_time', 'other'];
const CONTRACT_ST = ['draft', 'pending_approval', 'active', 'ended', 'rejected'];
const EVENT_KIND = ['hired', 'activated', 'transferred', 'promoted', 'status_changed', 'terminated', 'contract_activated', 'note'];
const TASK_KIND = ['onboarding', 'offboarding'];
const ITEM_KIND = ['earning', 'deduction'];
const VAC_ST = ['draft', 'open', 'closed'];
const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected'];
const ITV_ST = ['scheduled', 'done', 'cancelled'];
const reason5 = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 5, maxLength: 500 };

// ---------------- pickers ----------------
/** Names for the pickers, loaded only when the reader may see them. A list the reader cannot see stays empty and its picker is left out. */
export interface Lookups { branches: Opt[]; departments: Opt[]; positions: Opt[]; leaveTypes: Opt[]; shifts: Opt[]; employees: Opt[]; people: Opt[]; interviewers: Opt[] }
const NONE: Lookups = { branches: [], departments: [], positions: [], leaveTypes: [], shifts: [], employees: [], people: [], interviewers: [] };
export function useLookups(want: { org?: boolean; leave?: boolean; shifts?: boolean; employees?: boolean }) {
  const { can } = useAuth(); const [lk, setLk] = useState<Lookups>(NONE);
  const { org, leave, shifts, employees } = want;
  useEffect(() => {
    const get = (ok: boolean, path: string) => (ok ? api<any[]>('GET', path).catch(() => []) : Promise.resolve([]));
    let live = true;
    Promise.all([
      get(!!org && can('org.branches.read'), '/branches'), get(!!org && can('org.departments.read'), '/departments'), get(!!org && can('hr.roster.read'), '/admin/hr/positions'),
      get(!!leave, '/admin/hr/leave/types'), get(!!shifts && can('hr.attendance.read'), '/admin/hr/shifts'), get(!!employees && can('hr.employees.read'), '/admin/hr/employees'),
    ]).then(([b, d, p, lt, s, e]) => {
      if (!live) return;
      const raw = (value: string, l: string): Opt => ({ value, l, raw: true });
      setLk({
        branches: b.map((x: any) => raw(x.id, x.name)), departments: d.map((x: any) => raw(x.id, x.name)), positions: p.map((x: any) => raw(x.id, x.title)),
        leaveTypes: lt.map((x: any) => raw(x.id, x.name)), shifts: s.map((x: any) => raw(x.id, `${x.name} (${String(x.start_time).slice(0, 5)}–${String(x.end_time).slice(0, 5)})`)),
        employees: e.filter((x: any) => x.status !== 'terminated').map((x: any) => raw(x.id, `${x.full_name} (${x.employee_no})`)), // pickers: people still employed
        people: e.map((x: any) => raw(x.id, `${x.full_name} (${x.employee_no})`)), // names in lists, including former staff
        interviewers: e.filter((x: any) => x.status === 'active' && x.user_id).map((x: any) => raw(x.user_id, x.full_name)),
      });
    });
    return () => { live = false; };
  }, [can, org, leave, shifts, employees]);
  return lk;
}
export const nameOf = (list: Opt[], id: unknown) => (id ? list.find(o => o.value === id)?.l ?? null : null);
const pick = (name: string, label: string, options: Opt[], extra: Partial<FieldDef> = {}): FieldDef[] => (options.length ? [{ name, label, type: 'select', options, ...extra }] : []);
/** Every day from `from` to `to` (inclusive), as YYYY-MM-DD. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []; const d = new Date(`${from}T00:00:00Z`); const end = new Date(`${to}T00:00:00Z`);
  if (isNaN(+d) || isNaN(+end)) return out;
  while (d <= end && out.length < 63) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

// ---------------- employees ----------------
function Tasks({ id, tasks, manage, reload }: { id: string; tasks: any[]; manage: boolean; reload: () => Promise<void> }) {
  const { t } = useI18n(); const [kind, setKind] = useState('onboarding'); const [title, setTitle] = useState(''); const [err, setErr] = useState<unknown>(null);
  const done = async (taskId: string) => { setErr(null); try { await api('POST', `/admin/hr/tasks/${taskId}/done`); await reload(); } catch (x) { setErr(x); } };
  const add = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/hr/employees/${id}/tasks`, { kind, title: title.trim() }); setTitle(''); await reload(); } catch (x) { setErr(x); } };
  return (
    <div>
      <h3>{t('emp.tasks')}</h3><ErrorBox error={err} />
      {tasks.length === 0 ? <p className="muted small">{t('emp.no_tasks')}</p> : <ul className="list">{tasks.map(k => (
        <li key={k.id} data-task={k.id}>{k.done_at ? '✔ ' : '○ '}<span className="badge badge-muted">{t(`task.${k.kind}`)}</span> {k.title}
          {!k.done_at && manage && <button className="btn btn-small" onClick={() => done(k.id)}>{t('emp.task_done')}</button>}</li>))}</ul>}
      {manage && <form className="row" onSubmit={add} aria-label={t('emp.add_task')}>
        <select aria-label={t('emp.task_kind')} value={kind} onChange={e => setKind(e.target.value)}>{opts('task.', TASK_KIND).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select>
        <input aria-label={t('emp.task_title')} value={title} onChange={e => setTitle(e.target.value)} required minLength={3} maxLength={200} />
        <button className="btn btn-small">{t('emp.add_task')}</button>
      </form>}
    </div>
  );
}

const contractFields: FieldDef[] = [
  { name: 'type', label: 'ctr.type', type: 'select', required: true, options: opts('ctr.type.', CONTRACT_TYPES) },
  { name: 'startDate', label: 'ctr.start', type: 'date', required: true }, { name: 'endDate', label: 'ctr.end', type: 'date', hint: 'ctr.end_hint' },
  { name: 'baseSalary', label: 'ctr.base', type: 'number', required: true, min: 0, hint: 'ctr.base_hint' }, { name: 'weeklyHours', label: 'ctr.hours', type: 'number', min: 1, max: 80, hint: 'ctr.hours_hint' },
  { name: 'notes', label: 'ctr.notes', type: 'textarea', maxLength: 500 },
];
type Item = { code: string; label: string; kind: string; amount: string };
function ContractDraft({ id, onDone }: { id: string; onDone: (msg: string) => Promise<void> }) {
  const { t } = useI18n(); const [v, setV] = useState<Record<string, any>>({}); const [items, setItems] = useState<Item[]>([]); const [submit, setSubmit] = useState(true); const [err, setErr] = useState<unknown>(null);
  const setItem = (i: number, k: keyof Item, x: string) => setItems(list => list.map((it, n) => (n === i ? { ...it, [k]: x } : it)));
  const send = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try {
      const body = { ...toBody(contractFields, v), ...(items.length ? { items: items.map(it => ({ code: it.code.trim(), label: it.label.trim(), kind: it.kind, amount: Number(it.amount) })) } : {}) };
      const c = await api<any>('POST', `/admin/hr/employees/${id}/contracts`, body);
      if (submit) await api('POST', `/admin/hr/contracts/${c.id}/submit`);
      setV({}); setItems([]); await onDone(t(submit ? 'ctr.submitted' : 'ctr.drafted'));
    } catch (x) { setErr(x); }
  };
  return (
    <details className="card"><summary><strong>{t('ctr.new')}</strong></summary>
      <form className="grid-form" onSubmit={send} aria-label={t('ctr.new')}>
        <ErrorBox error={err} /><Notice>{t('ctr.no_legal_values')}</Notice>
        <FormFields fields={contractFields} values={v} set={(n, x) => setV(o => ({ ...o, [n]: x }))} />
        <div className="wide"><h3>{t('ctr.items')}</h3><p className="small muted">{t('ctr.items_hint')}</p>
          {items.map((it, i) => (
            <div className="row" key={i} data-item={i}>
              <input aria-label={t('ctr.item_code')} dir="ltr" value={it.code} onChange={e => setItem(i, 'code', e.target.value)} required pattern="[a-z][a-z0-9_]{1,40}" />
              <input aria-label={t('ctr.item_label')} value={it.label} onChange={e => setItem(i, 'label', e.target.value)} required maxLength={100} />
              <select aria-label={t('ctr.item_kind')} value={it.kind} onChange={e => setItem(i, 'kind', e.target.value)}>{opts('ctr.kind.', ITEM_KIND).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select>
              <input aria-label={t('ctr.item_amount')} type="number" step="0.01" min={0} value={it.amount} onChange={e => setItem(i, 'amount', e.target.value)} required />
              <button type="button" className="btn btn-small btn-ghost" onClick={() => setItems(l => l.filter((_, n) => n !== i))}>{t('ctr.item_remove')}</button>
            </div>))}
          <button type="button" className="btn btn-small" onClick={() => setItems(l => [...l, { code: '', label: '', kind: 'earning', amount: '' }])}>{t('ctr.item_add')}</button>
        </div>
        <label className="check"><input type="checkbox" checked={submit} onChange={e => setSubmit(e.target.checked)} /> {t('ctr.submit_now')}</label>
        <button className="btn btn-primary">{t('ctr.save')}</button>
      </form>
    </details>
  );
}
function Contracts({ id, terminated }: { id: string; terminated: boolean }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth();
  const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const read = can('hr.contracts.read'); const manage = can('hr.contracts.manage');
  const load = useCallback(async () => { setErr(null); try { setRows(await api('GET', `/admin/hr/employees/${id}/contracts`)); } catch (x) { setErr(x); } }, [id]);
  const submit = async (cid: string) => { setErr(null); try { await api('POST', `/admin/hr/contracts/${cid}/submit`); setMsg(t('ctr.submitted')); await load(); } catch (x) { setErr(x); } };
  if (!read && !manage) return null;
  return (
    <div>
      <h3>{t('ctr.title')}</h3><ErrorBox error={err} />{msg && <Notice kind="ok">{msg}</Notice>}
      {read && !rows && <p><button className="btn btn-small" onClick={load}>{t('ctr.show')}</button> <span className="small muted">{t('ctr.logged')}</span></p>}
      {rows && (rows.length === 0 ? <p className="muted small">{t('ctr.none')}</p> : <table className="table"><thead><tr><th>{t('ctr.type')}</th><th>{t('f.status')}</th><th>{t('ctr.start')}</th><th>{t('ctr.end')}</th><th>{t('ctr.base')}</th><th>{t('ctr.items')}</th><th /></tr></thead>
        <tbody>{rows.map(c => <tr key={c.id} data-contract={c.id}><td>{fmt(c.type, enumOf('ctr.type.', CONTRACT_TYPES))}</td><td>{fmt(c.status, enumOf('ctr.st.', CONTRACT_ST))}</td><td>{fmt(c.start_date, 'date')}</td><td>{fmt(c.end_date, 'date')}</td><td>{fmt(c.base_salary, 'money')}</td>
          <td className="small">{(c.items ?? []).map((i: any) => `${i.label}: ${i.kind === 'deduction' ? '−' : '+'}${fmt(i.amount, 'money')}`).join(' · ') || '—'}</td>
          <td>{c.status === 'draft' && manage && <button className="btn btn-small" onClick={() => submit(c.id)}>{t('ctr.submit')}</button>}</td></tr>)}</tbody></table>)}
      {manage && !terminated && <ContractDraft id={id} onDone={async m => { setMsg(m); if (read) await load(); }} />}
    </div>
  );
}
function Balances({ id }: { id: string }) {
  const { t } = useI18n(); const { data, error } = useRecord<any[]>(`/admin/hr/employees/${id}/leave/balances`);
  return <div><h3>{t('lv.balances')}</h3><ErrorBox error={error} />{!data && !error ? <Loading /> : data && (data.length === 0 ? <p className="muted small">{t('lv.no_tracked')}</p> : <ul>{data.map(b => <li key={b.id}>{b.name}: <strong>{b.balance}</strong> {t('lv.days')}</li>)}</ul>)}</div>;
}
function Attendance({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { data, error, load } = useRecord<any[]>(`/admin/hr/employees/${id}/attendance`);
  const [err, setErr] = useState<unknown>(null); const [v, setV] = useState<Record<string, any>>({}); const [msg, setMsg] = useState<string | null>(null);
  const fields: FieldDef[] = [{ name: 'workDate', label: 'att.day', type: 'date', required: true }, { name: 'clockIn', label: 'att.in', type: 'datetime', required: true }, { name: 'clockOut', label: 'att.out', type: 'datetime', required: true }, reason5];
  const approve = async (rid: string) => { setErr(null); try { await api('POST', `/admin/hr/attendance/${rid}/overtime/approve`); setMsg(t('att.ot_approved')); await load(); } catch (x) { setErr(x); } };
  const correct = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', '/admin/hr/attendance/corrections', { employeeId: id, ...toBody(fields, v) }); setV({}); setMsg(t('att.correction_sent')); } catch (x) { setErr(x); } };
  return (
    <div>
      <h3>{t('att.title')}</h3><p className="small muted">{t('att.last30')}</p><ErrorBox error={error ?? err} />{msg && <Notice kind="ok">{msg}</Notice>}
      {!data && !error ? <Loading /> : data && (data.length === 0 ? <p className="muted small">{t('att.none')}</p> : <table className="table"><thead><tr><th>{t('att.day')}</th><th>{t('att.in')}</th><th>{t('att.out')}</th><th>{t('att.late')}</th><th>{t('att.worked')}</th><th>{t('att.overtime')}</th><th /></tr></thead>
        <tbody>{data.map(r => <tr key={r.id} data-record={r.id}><td>{fmt(r.work_date, 'date')}</td><td>{fmt(r.clock_in, 'datetime')}</td><td>{r.clock_out ? fmt(r.clock_out, 'datetime') : <span className="badge badge-warn">{t('att.open')}</span>}</td><td>{r.late_minutes}</td><td>{r.worked_minutes}</td>
          <td>{r.overtime_minutes}{r.overtime_approved ? ` ✔` : ''}</td><td>{r.overtime_minutes > 0 && !r.overtime_approved && can('hr.attendance.approve') && <button className="btn btn-small" onClick={() => approve(r.id)}>{t('att.approve_ot')}</button>}</td></tr>)}</tbody></table>)}
      {can('hr.attendance.manage') && <details><summary>{t('att.correct')}</summary><form className="grid-form" onSubmit={correct} aria-label={t('att.correct')}><p className="small muted wide">{t('att.correct_hint')}</p><FormFields fields={fields} values={v} set={(n, x) => setV(o => ({ ...o, [n]: x }))} /><button className="btn btn-primary">{t('att.correct')}</button></form></details>}
    </div>
  );
}
function EmployeeDetail({ id, status, reload }: { id: string; status: string; reload: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth();
  const { data, error, load } = useRecord(`/admin/hr/employees/${id}`); const ev = useRecord<any[]>(`/admin/hr/employees/${id}/events`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const terminated = status === 'terminated';
  return (
    <div className="columns-2">
      <div>
        <Facts items={[['emp.no', <span dir="ltr">{data.employee_no}</span>], ['f.status', fmt(data.status, enumOf('emp.st.', EMP_ST))], ['emp.hire_date', fmt(data.hire_date, 'date')], ['emp.end_date', fmt(data.end_date, 'date')], ['emp.birth_date', fmt(data.birth_date, 'date')],
          ['f.phone', <span dir="ltr">{data.phone ?? '—'}</span>], ['emp.email', <span dir="ltr">{data.email ?? '—'}</span>], ['emp.national_id', <span dir="ltr">{data.national_id ?? '—'}</span>], ['emp.bank', <span dir="ltr">{data.bank_account ?? '—'}</span>]]} />
        {!can('hr.employees.sensitive') && <p className="small muted">{t('emp.masked')}</p>}
        <Tasks id={id} tasks={data.tasks ?? []} manage={can('hr.employees.manage') && !terminated} reload={async () => { await load(); await reload(); }} />
        <Contracts id={id} terminated={terminated} />
        <StaffFiles purpose="employee_document" entityId={id} writePerm="hr.employees.manage" title="files.employee_docs" />
      </div>
      <div>
        <h3>{t('emp.history')}</h3>
        {ev.data ? <ol className="timeline">{ev.data.map((e: any, n: number) => <li key={n}>{fmt(e.created_at, 'datetime')} · {fmt(e.kind, enumOf('ev.', EVENT_KIND))}{e.reason ? <span className="muted"> · {e.reason}</span> : null}</li>)}</ol> : <ErrorBox error={ev.error} />}
        {can('hr.leave.manage') && <Balances id={id} />}
        {can('hr.attendance.read') && <Attendance id={id} />}
      </div>
    </div>
  );
}

export function employeesConfig(lk: Lookups, canRead: boolean): ResourceConfig {
  const branch = pick('branchId', 'emp.branch', lk.branches), dept = pick('departmentId', 'emp.department', lk.departments), pos = pick('jobPositionId', 'emp.position', lk.positions);
  return {
    title: 'emp.title', path: '/admin/hr/employees', rowKey: 'id', empty: 'emp.empty', embedded: true,
    filters: [{ name: 'status', label: 'f.status', options: opts('emp.st.', EMP_ST) }, ...(lk.branches.length ? [{ name: 'branchId', label: 'emp.branch', options: lk.branches }] : [])],
    search: { name: 'q', label: 'emp.search' },
    columns: [{ key: 'employee_no', label: 'emp.no', ltr: true }, { key: 'full_name', label: 'f.name' }, { key: 'position', label: 'emp.position' }, { key: 'branch', label: 'emp.branch', get: r => nameOf(lk.branches, r.branch_id) },
      { key: 'status', label: 'f.status', fmt: enumOf('emp.st.', EMP_ST) }, { key: 'hire_date', label: 'emp.hire_date', fmt: 'date' }],
    detail: canRead ? (row, reload) => <EmployeeDetail id={row.id} status={row.status} reload={reload} /> : undefined,
    create: { label: 'emp.create', perm: ['hr.employees.manage'], path: '/admin/hr/employees', done: 'emp.created',
      fields: [{ name: 'fullName', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 150 }, { name: 'hireDate', label: 'emp.hire_date', type: 'date', required: true },
        { name: 'phone', label: 'f.phone', type: 'text', maxLength: 30, ltr: true }, { name: 'email', label: 'emp.email', type: 'text', maxLength: 200, ltr: true }, { name: 'birthDate', label: 'emp.birth_date', type: 'date' },
        { name: 'nationalId', label: 'emp.national_id', type: 'text', maxLength: 40, ltr: true, hint: 'emp.encrypted_hint' }, { name: 'bankAccount', label: 'emp.bank', type: 'text', maxLength: 60, ltr: true, hint: 'emp.encrypted_hint' },
        ...branch, ...dept, ...pos, ...pick('managerId', 'emp.manager', lk.employees)] },
    actions: [
      { key: 'edit', label: 'common.edit', perm: ['hr.employees.manage'], when: r => r.status !== 'terminated', method: 'PATCH', path: r => `/admin/hr/employees/${r.id}`, done: 'emp.saved',
        fields: [{ name: 'fullName', label: 'f.name', type: 'text', minLength: 2, maxLength: 150, initial: r => r.full_name ?? '' }, { name: 'phone', label: 'f.phone', type: 'text', maxLength: 30, ltr: true, initial: r => r.phone ?? '' }, { name: 'email', label: 'emp.email', type: 'text', maxLength: 200, ltr: true, initial: r => r.email ?? '' }] },
      { key: 'activate', label: 'emp.activate', perm: ['hr.employees.manage'], when: r => r.status === 'onboarding', method: 'POST', path: r => `/admin/hr/employees/${r.id}/activate`, done: 'emp.activated' },
      { key: 'transfer', label: 'emp.transfer', perm: ['hr.employees.manage'], when: r => r.status === 'active', method: 'POST', path: r => `/admin/hr/employees/${r.id}/transfer`, done: 'emp.transfer_requested',
        fields: [...branch, ...dept, ...pos, ...pick('managerId', 'emp.manager', lk.employees), reason5] },
      { key: 'shift', label: 'shf.assign', perm: ['hr.attendance.manage'], when: r => r.status !== 'terminated' && lk.shifts.length > 0, method: 'POST', path: r => `/admin/hr/employees/${r.id}/schedule`, done: 'shf.assigned',
        fields: [{ name: 'templateId', label: 'shf.template', type: 'select', required: true, options: lk.shifts }, { name: 'from', label: 'shf.from', type: 'date', required: true }, { name: 'to', label: 'shf.to', type: 'date', required: true, hint: 'shf.range_hint' }],
        body: v => ({ templateId: v.templateId, dates: daysBetween(v.from, v.to) }) },
      { key: 'grant', label: 'lv.grant', perm: ['hr.leave.manage'], when: r => r.status !== 'terminated' && lk.leaveTypes.length > 0, method: 'POST', path: r => `/admin/hr/employees/${r.id}/leave/grant`, done: 'lv.granted',
        fields: [{ name: 'leaveTypeId', label: 'lv.type', type: 'select', required: true, options: lk.leaveTypes }, { name: 'days', label: 'lv.days_n', type: 'number', required: true, min: -365, max: 365, hint: 'lv.grant_hint' }, { name: 'reason', label: 'f.reason', type: 'text', required: true, minLength: 3, maxLength: 300 }] },
      { key: 'terminate', label: 'emp.terminate', perm: ['hr.employees.manage'], when: r => r.status !== 'terminated', method: 'POST', path: r => `/admin/hr/employees/${r.id}/termination`, done: 'emp.termination_requested', danger: true,
        fields: [{ name: 'endDate', label: 'emp.end_date', type: 'date', required: true }, reason5] },
    ],
  };
}
const expiringConfig: ResourceConfig = {
  title: 'ctr.expiring', intro: 'ctr.expiring_intro', path: '/admin/hr/contracts/expiring', rowKey: 'id', empty: 'ctr.expiring_empty', embedded: true,
  filters: [{ name: 'days', label: 'ctr.within', options: ['30', '60', '90', '180'].map(d => ({ value: d, l: d, raw: true })) }],
  columns: [{ key: 'full_name', label: 'f.name' }, { key: 'type', label: 'ctr.type', fmt: enumOf('ctr.type.', CONTRACT_TYPES) }, { key: 'end_date', label: 'ctr.end', fmt: 'date' }, { key: 'expired', label: 'ctr.expired', fmt: 'bool' }],
};
const positionsConfig = (lk: Lookups): ResourceConfig => ({
  title: 'pos.title', path: '/admin/hr/positions', rowKey: 'id', empty: 'pos.empty', embedded: true,
  columns: [{ key: 'title', label: 'pos.name' }, { key: 'department', label: 'emp.department', get: r => nameOf(lk.departments, r.department_id) }],
  create: { label: 'pos.create', perm: ['hr.employees.manage'], path: '/admin/hr/positions', done: 'pos.created', fields: [{ name: 'title', label: 'pos.name', type: 'text', required: true, minLength: 2, maxLength: 120 }, ...pick('departmentId', 'emp.department', lk.departments)] },
});

export function EmployeesPage() {
  const { t } = useI18n(); const { can } = useAuth();
  const lk = useLookups({ org: true, leave: can('hr.leave.manage'), shifts: can('hr.attendance.manage'), employees: true });
  const canRead = can('hr.employees.read');
  const list = useMemo(() => employeesConfig(lk, canRead), [lk, canRead]); const positions = useMemo(() => positionsConfig(lk), [lk]);
  const tabs = [{ key: 'list', title: t('emp.tab_list'), body: () => <ResourcePage config={list} /> }];
  if (can('hr.contracts.read')) tabs.push({ key: 'expiring', title: t('ctr.expiring'), body: () => <ResourcePage config={expiringConfig} /> });
  if (can('hr.roster.read')) tabs.push({ key: 'positions', title: t('pos.title'), body: () => <ResourcePage config={positions} /> });
  return <Page title={t('emp.title')} intro={t('emp.intro')}><Tabs label={t('emp.title')} tabs={tabs} /></Page>;
}

// ---------------- time and leave ----------------
const pendingConfig: ResourceConfig = {
  title: 'lv.pending', intro: 'lv.pending_intro', path: '/admin/hr/leave/pending', rowKey: 'id', empty: 'lv.pending_empty', embedded: true,
  columns: [{ key: 'full_name', label: 'f.name' }, { key: 'type', label: 'lv.type' }, { key: 'start_date', label: 'lv.from', fmt: 'date' }, { key: 'end_date', label: 'lv.to', fmt: 'date' }, { key: 'days', label: 'lv.days_n' }, { key: 'reason', label: 'f.reason' }],
  actions: [
    { key: 'approve', label: 'lv.approve', method: 'POST', path: r => `/admin/hr/leave/requests/${r.id}/decision`, done: 'lv.approved',
      fields: [{ name: 'note', label: 'lv.note', type: 'text', maxLength: 500 }, { name: 'documentVerified', label: 'lv.doc_verified', type: 'checkbox' }],
      body: v => ({ approve: true, ...(v.note?.trim() ? { note: v.note.trim() } : {}), documentVerified: !!v.documentVerified }) },
    { key: 'reject', label: 'lv.reject', method: 'POST', path: r => `/admin/hr/leave/requests/${r.id}/decision`, done: 'lv.rejected', danger: true,
      fields: [{ name: 'note', label: 'lv.note', type: 'text', maxLength: 500 }], body: v => ({ approve: false, ...(v.note?.trim() ? { note: v.note.trim() } : {}) }) },
  ],
};
function LeaveCalendar() {
  const { t } = useI18n(); const fmt = useFormat(); const now = new Date().toISOString().slice(0, 7); const [month, setMonth] = useState(now);
  const from = `${month}-01`; const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const { data, error } = useRecord<any[]>(`/admin/hr/leave/calendar?from=${from}&to=${last}`);
  return (
    <div className="embedded">
      <Field label={t('lv.month')}><input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} /></Field>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : data && (data.length === 0 ? <Notice>{t('lv.calendar_empty')}</Notice> : <table className="table"><thead><tr><th>{t('f.name')}</th><th>{t('lv.type')}</th><th>{t('lv.from')}</th><th>{t('lv.to')}</th></tr></thead>
        <tbody>{data.map((r, n) => <tr key={n}><td>{r.full_name}</td><td>{r.type}</td><td>{fmt(r.start_date, 'date')}</td><td>{fmt(r.end_date, 'date')}</td></tr>)}</tbody></table>)}
    </div>
  );
}
const typesConfig: ResourceConfig = {
  title: 'lv.types', intro: 'lv.types_intro', path: '/admin/hr/leave/types', rowKey: 'id', empty: 'lv.types_empty', embedded: true,
  columns: [{ key: 'code', label: 'lv.code', ltr: true }, { key: 'name', label: 'f.name' }, { key: 'paid', label: 'lv.paid', fmt: 'bool' }, { key: 'tracked', label: 'lv.tracked', fmt: 'bool' }, { key: 'requires_document', label: 'lv.requires_doc', fmt: 'bool' }],
  create: { label: 'lv.type_create', perm: ['hr.leave.manage'], path: '/admin/hr/leave/types', done: 'lv.type_created',
    fields: [{ name: 'code', label: 'lv.code', type: 'text', required: true, maxLength: 31, ltr: true, hint: 'lv.code_hint' }, { name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 80 },
      { name: 'paid', label: 'lv.paid', type: 'checkbox' }, { name: 'tracked', label: 'lv.tracked', type: 'checkbox' }, { name: 'requiresDocument', label: 'lv.requires_doc', type: 'checkbox' }] },
};
const year = new Date().getUTCFullYear();
const holidaysConfig: ResourceConfig = {
  title: 'hol.title', intro: 'hol.intro', path: '/admin/hr/holidays', rowKey: 'day', empty: 'hol.empty', embedded: true,
  filters: [{ name: 'year', label: 'hol.year', options: [year - 1, year, year + 1].map(y => ({ value: String(y), l: String(y), raw: true })) }],
  columns: [{ key: 'day', label: 'hol.day', fmt: 'date' }, { key: 'name', label: 'f.name' }],
  create: { label: 'hol.create', perm: ['hr.leave.manage'], path: '/admin/hr/holidays', done: 'hol.created', fields: [{ name: 'day', label: 'hol.day', type: 'date', required: true }, { name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 100 }] },
};
const shiftsConfig: ResourceConfig = {
  title: 'shf.title', intro: 'shf.intro', path: '/admin/hr/shifts', rowKey: 'id', empty: 'shf.empty', embedded: true,
  columns: [{ key: 'name', label: 'f.name' }, { key: 'start_time', label: 'shf.start', ltr: true, get: r => String(r.start_time ?? '').slice(0, 5) }, { key: 'end_time', label: 'shf.end', ltr: true, get: r => String(r.end_time ?? '').slice(0, 5) }, { key: 'break_minutes', label: 'shf.break', fmt: 'number' }],
  create: { label: 'shf.create', perm: ['hr.attendance.manage'], path: '/admin/hr/shifts', done: 'shf.created',
    fields: [{ name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 60 }, { name: 'startTime', label: 'shf.start', type: 'time', required: true }, { name: 'endTime', label: 'shf.end', type: 'time', required: true, hint: 'shf.night_hint' }, { name: 'breakMinutes', label: 'shf.break', type: 'number', min: 0, max: 240 }] },
};
export function LeavePage() {
  const { t } = useI18n(); const { can } = useAuth(); const tabs: { key: string; title: string; body: () => ReactNode }[] = [];
  if (can('hr.leave.approve')) tabs.push({ key: 'pending', title: t('lv.pending'), body: () => <ResourcePage config={pendingConfig} /> });
  if (can('hr.roster.read')) tabs.push({ key: 'calendar', title: t('lv.calendar'), body: () => <LeaveCalendar /> });
  if (can('hr.leave.manage')) tabs.push({ key: 'types', title: t('lv.types'), body: () => <ResourcePage config={typesConfig} /> }, { key: 'holidays', title: t('hol.title'), body: () => <ResourcePage config={holidaysConfig} /> });
  if (can('hr.attendance.read')) tabs.push({ key: 'shifts', title: t('shf.title'), body: () => <ResourcePage config={shiftsConfig} /> });
  return <Page title={t('lv.title')} intro={t('lv.intro')}><Tabs label={t('lv.title')} tabs={tabs} /></Page>;
}

// ---------------- recruitment ----------------
function Applications({ vacancy, lk }: { vacancy: any; lk: Lookups }) {
  const config = useMemo<ResourceConfig>(() => ({
    title: 'app.title', path: `/admin/hr/vacancies/${vacancy.id}/applications`, rowKey: 'id', empty: 'app.empty', embedded: true,
    columns: [{ key: 'full_name', label: 'f.name' }, { key: 'stage', label: 'app.stage', fmt: enumOf('app.stage.', STAGES) }, { key: 'avg_score', label: 'app.score' }, { key: 'decision_reason', label: 'f.reason' }],
    actions: [
      { key: 'screen', label: 'app.to_screening', perm: ['hr.recruitment.manage'], when: r => r.stage === 'applied', method: 'POST', path: r => `/admin/hr/applications/${r.id}/advance`, body: () => ({ stage: 'screening' }), done: 'app.advanced' },
      { key: 'interview', label: 'app.schedule', perm: ['hr.recruitment.manage'], when: r => ['screening', 'interview'].includes(r.stage), method: 'POST', path: r => `/admin/hr/applications/${r.id}/interviews`, done: 'app.scheduled',
        fields: [{ name: 'scheduledAt', label: 'app.when', type: 'datetime', required: true }, { name: 'interviewerId', label: 'app.interviewer', type: 'select', required: true, options: lk.interviewers, hint: 'app.interviewer_hint' }] },
      { key: 'offer', label: 'app.to_offer', perm: ['hr.recruitment.manage'], when: r => r.stage === 'interview', method: 'POST', path: r => `/admin/hr/applications/${r.id}/advance`, body: () => ({ stage: 'offer' }), done: 'app.advanced' },
      { key: 'hire', label: 'app.hire', perm: ['hr.recruitment.decide'], when: r => r.stage === 'offer', method: 'POST', path: r => `/admin/hr/applications/${r.id}/decision`, done: 'app.hired',
        fields: [{ name: 'reason', label: 'f.reason', type: 'text', required: true, minLength: 3, maxLength: 500 }, { name: 'hireDate', label: 'emp.hire_date', type: 'date' }, ...pick('positionId', 'emp.position', lk.positions)],
        body: v => ({ decision: 'hire', ...toBody([{ name: 'reason', label: '', type: 'text' }, { name: 'hireDate', label: '', type: 'date' }, { name: 'positionId', label: '', type: 'select' }], v) }) },
      { key: 'reject', label: 'app.reject', perm: ['hr.recruitment.decide'], when: r => !['hired', 'rejected'].includes(r.stage), method: 'POST', path: r => `/admin/hr/applications/${r.id}/decision`, done: 'app.rejected', danger: true,
        fields: [{ name: 'reason', label: 'f.reason', type: 'text', required: true, minLength: 3, maxLength: 500 }], body: v => ({ decision: 'reject', reason: String(v.reason ?? '').trim() }) },
    ],
  }), [vacancy.id, lk]);
  return <ResourcePage config={config} />;
}
function AddCandidate({ vacancyId, onDone }: { vacancyId: string; onDone: () => void }) {
  const { t } = useI18n(); const [list, setList] = useState<any[]>([]); const [cid, setCid] = useState(''); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { api<any[]>('GET', '/admin/hr/candidates').then(setList).catch(setErr); }, []);
  const add = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/hr/vacancies/${vacancyId}/applications`, { candidateId: cid }); setCid(''); onDone(); } catch (x) { setErr(x); } };
  return <form className="row" onSubmit={add} aria-label={t('app.add')}><ErrorBox error={err} /><select aria-label={t('app.candidate')} value={cid} onChange={e => setCid(e.target.value)} required><option value="">—</option>{list.map(c => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select><button className="btn btn-small">{t('app.add')}</button></form>;
}
function VacancyDetail({ row, lk }: { row: any; lk: Lookups }) {
  const { can } = useAuth(); const [n, setN] = useState(0);
  return <div>{row.status === 'open' && can('hr.recruitment.manage') && <AddCandidate vacancyId={row.id} onDone={() => setN(x => x + 1)} />}<Applications key={n} vacancy={row} lk={lk} /></div>;
}
const vacanciesConfig = (lk: Lookups): ResourceConfig => ({
  title: 'vac.title', path: '/admin/hr/vacancies', rowKey: 'id', empty: 'vac.empty', embedded: true,
  columns: [{ key: 'title', label: 'vac.name' }, { key: 'branch', label: 'emp.branch', get: r => nameOf(lk.branches, r.branch_id) }, { key: 'openings', label: 'vac.openings', fmt: 'number' }, { key: 'hired', label: 'vac.hired', fmt: 'number' }, { key: 'status', label: 'f.status', fmt: enumOf('vac.st.', VAC_ST) }, { key: 'created_at', label: 'f.created', fmt: 'date' }],
  detail: row => <VacancyDetail row={row} lk={lk} />,
  create: { label: 'vac.create', perm: ['hr.recruitment.manage'], path: '/admin/hr/vacancies', done: 'vac.created',
    fields: [{ name: 'title', label: 'vac.name', type: 'text', required: true, minLength: 3, maxLength: 150 }, { name: 'openings', label: 'vac.openings', type: 'number', min: 1, max: 100 }, ...pick('branchId', 'emp.branch', lk.branches), ...pick('departmentId', 'emp.department', lk.departments), { name: 'description', label: 'vac.description', type: 'textarea', maxLength: 3000 }] },
  actions: [
    { key: 'open', label: 'vac.open', perm: ['hr.recruitment.manage'], when: r => r.status !== 'open', method: 'POST', path: r => `/admin/hr/vacancies/${r.id}/status`, body: () => ({ status: 'open' }), done: 'vac.opened' },
    { key: 'close', label: 'vac.close', perm: ['hr.recruitment.manage'], when: r => r.status === 'open', method: 'POST', path: r => `/admin/hr/vacancies/${r.id}/status`, body: () => ({ status: 'closed' }), done: 'vac.closed', danger: true },
  ],
});
const candidatesConfig: ResourceConfig = {
  title: 'cand.title', intro: 'cand.intro', path: '/admin/hr/candidates', rowKey: 'id', empty: 'cand.empty', embedded: true,
  detail: row => <StaffFiles purpose="candidate_cv" entityId={row.id} writePerm="hr.recruitment.manage" title="files.cv" />, search: { name: 'q', label: 'f.search' },
  columns: [{ key: 'full_name', label: 'f.name' }, { key: 'phone', label: 'f.phone', ltr: true }, { key: 'email', label: 'emp.email', ltr: true }, { key: 'source', label: 'cand.source' }, { key: 'created_at', label: 'f.created', fmt: 'date' }],
  create: { label: 'cand.create', perm: ['hr.recruitment.manage'], path: '/admin/hr/candidates', done: 'cand.created',
    fields: [{ name: 'fullName', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 150 }, { name: 'phone', label: 'f.phone', type: 'text', maxLength: 30, ltr: true }, { name: 'email', label: 'emp.email', type: 'text', ltr: true, maxLength: 200 }, { name: 'source', label: 'cand.source', type: 'text', maxLength: 60 }, { name: 'notes', label: 'cand.notes', type: 'textarea', maxLength: 1000 }] },
};
export function RecruitmentPage() {
  const { t } = useI18n(); const lk = useLookups({ org: true, employees: true }); const vac = useMemo(() => vacanciesConfig(lk), [lk]);
  return <Page title={t('rec.title')} intro={t('rec.intro')}><Tabs label={t('rec.title')} tabs={[{ key: 'vacancies', title: t('vac.title'), body: () => <ResourcePage config={vac} /> }, { key: 'candidates', title: t('cand.title'), body: () => <ResourcePage config={candidatesConfig} /> }]} /></Page>;
}

/** Interviews assigned to the signed-in person (no HR permission needed: you only see your own). Shown on the account page when there are any. */
export function MyInterviews() {
  const { t } = useI18n(); const fmt = useFormat();
  const [rows, setRows] = useState<any[] | null>(null); const [open, setOpen] = useState<string | null>(null); const [score, setScore] = useState('3'); const [text, setText] = useState(''); const [err, setErr] = useState<unknown>(null);
  const load = useCallback(async () => { try { setRows(await api('GET', '/admin/hr/interviews/mine')); } catch { setRows([]); } }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows || rows.length === 0) return null;
  const send = async (e: FormEvent, id: string) => { e.preventDefault(); setErr(null); try { await api('POST', `/admin/hr/interviews/${id}/evaluation`, { score: Number(score), evaluation: text.trim() }); setOpen(null); setText(''); await load(); } catch (x) { setErr(x); } };
  return (
    <section className="card"><h2>{t('itv.title')}</h2>
      <ul className="list">{rows.map(r => <li key={r.id} data-interview={r.id}><div className="approval-head"><strong>{r.full_name}</strong><span className="muted small">{r.title} · {fmt(r.scheduled_at, 'datetime')}</span><span className="badge badge-muted">{fmt(r.status, enumOf('itv.st.', ITV_ST))}</span>
        {r.status === 'scheduled' && <button className="btn btn-small" onClick={() => setOpen(open === r.id ? null : r.id)}>{t('itv.evaluate')}</button>}</div>
        {open === r.id && <form className="subform" onSubmit={e => send(e, r.id)} aria-label={t('itv.evaluate')}><ErrorBox error={err} />
          <Field label={t('itv.score')}><select value={score} onChange={e => setScore(e.target.value)}>{['1', '2', '3', '4', '5'].map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
          <Field label={t('itv.evaluation')}><textarea value={text} onChange={e => setText(e.target.value)} required minLength={5} maxLength={2000} rows={3} /></Field>
          <button className="btn btn-primary">{t('itv.evaluate')}</button></form>}
      </li>)}</ul>
    </section>
  );
}
