import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { enumOf, Facts, FieldDef, FormFields, toBody, useFormat, useRecord } from '../components/Resource';
import { Files } from '../components/Files';

const LEAVE_ST = ['pending', 'approved', 'rejected', 'cancelled'];
const ITEM_KIND = ['earning', 'deduction'];
const PAY_METHODS = ['bank_transfer', 'cash', 'cheque'];

/** The signed-in employee's own records. Every figure comes from the server; nothing here decides lateness, balances or pay. */
export function MyWorkPage() {
  const { t } = useI18n(); const { data, error } = useRecord('/me/hr/profile');
  if (error) return <Page title={t('me.title')}>{error instanceof ApiError && error.code === 'no_employee_profile' ? <Notice>{t('me.no_profile')}</Notice> : <ErrorBox error={error} />}</Page>;
  if (!data) return <Page title={t('me.title')}><Loading /></Page>;
  const tabs: { key: string; title: string; body: () => ReactNode }[] = [
    { key: 'time', title: t('me.tab_time'), body: () => <MyTime /> }, { key: 'leave', title: t('me.tab_leave'), body: () => <MyLeave /> },
    { key: 'payslips', title: t('me.tab_payslips'), body: () => <MyPayslips /> }, { key: 'contract', title: t('me.tab_contract'), body: () => <MyContract profile={data} /> },
  ];
  return <Page title={t('me.title')} intro={t('me.intro')}><Tabs label={t('me.title')} tabs={tabs} /></Page>;
}

// ---------------- time ----------------
function MyTime() {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error, load } = useRecord<any[]>('/me/hr/attendance');
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false); const [fix, setFix] = useState<any>(null);
  const open = (data ?? []).find(r => !r.clock_out);
  const clock = async (dir: 'in' | 'out') => {
    setErr(null); setMsg(null); setBusy(true);
    try { const r = await api<any>('POST', `/me/hr/clock-${dir}`); setMsg(dir === 'in' ? (r.late_minutes > 0 ? t('me.clocked_in_late', { n: r.late_minutes }) : t('me.clocked_in')) : t('me.clocked_out', { n: r.worked_minutes ?? 0 })); await load(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return <div className="embedded">
    <section className="card clock-card">
      <ErrorBox error={err} />{msg && <Notice kind="ok">{msg}</Notice>}
      {!data && !error ? <Loading /> : open
        ? <><p>{t('me.since', { time: fmt(open.clock_in, 'datetime') })}</p><button className="btn btn-primary btn-big" disabled={busy} onClick={() => clock('out')}>{t('me.clock_out')}</button></>
        : <button className="btn btn-primary btn-big" disabled={busy} onClick={() => clock('in')}>{t('me.clock_in')}</button>}
      <p className="small muted">{t('me.clock_hint')}</p>
    </section>
    <h3>{t('att.title')}</h3><p className="small muted">{t('att.last30')}</p><ErrorBox error={error} />
    {data && (data.length === 0 ? <p className="muted small">{t('att.none')}</p> : <table className="table"><thead><tr><th>{t('att.day')}</th><th>{t('att.in')}</th><th>{t('att.out')}</th><th>{t('att.late')}</th><th>{t('att.worked')}</th><th>{t('att.overtime')}</th><th /></tr></thead>
      <tbody>{data.map(r => <tr key={r.id} data-record={r.id}><td>{fmt(r.work_date, 'date')}</td><td>{fmt(r.clock_in, 'datetime')}</td><td>{r.clock_out ? fmt(r.clock_out, 'datetime') : <span className="badge badge-warn">{t('att.open')}</span>}</td><td>{r.late_minutes}</td><td>{r.worked_minutes}</td><td>{r.overtime_minutes}{r.overtime_approved ? ' ✔' : ''}</td>
        <td><button className="btn btn-small btn-ghost" onClick={() => setFix(r)}>{t('me.fix')}</button></td></tr>)}</tbody></table>)}
    <Correction key={fix?.id ?? 'new'} record={fix} />
  </div>;
}
const correctionFields: FieldDef[] = [{ name: 'workDate', label: 'att.day', type: 'date', required: true }, { name: 'clockIn', label: 'att.in', type: 'datetime', required: true }, { name: 'clockOut', label: 'att.out', type: 'datetime', required: true }, { name: 'reason', label: 'f.reason', type: 'text', required: true, minLength: 5, maxLength: 500 }];
/** "2026-03-02T07:05:00Z" -> the value a datetime-local input shows in the reader's own time. */
const local = (iso: string | null | undefined) => { if (!iso) return ''; const d = new Date(iso); if (isNaN(+d)) return ''; return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
function Correction({ record }: { record: any }) {
  const { t } = useI18n();
  const [v, setV] = useState<Record<string, any>>(() => (record ? { workDate: String(record.work_date).slice(0, 10), clockIn: local(record.clock_in), clockOut: local(record.clock_out) } : {}));
  const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', '/me/hr/attendance/corrections', { ...toBody(correctionFields, v), ...(record ? { recordId: record.id } : {}) }); setV({}); setOk(true); } catch (x) { setErr(x); } };
  return <details className="card" open={!!record}><summary><strong>{t('att.correct')}</strong></summary>
    <form className="grid-form" onSubmit={send} aria-label={t('att.correct')}><ErrorBox error={err} />{ok && <Notice kind="ok">{t('att.correction_sent')}</Notice>}
      <p className="small muted wide">{t('att.correct_hint')}</p><FormFields fields={correctionFields} values={v} set={(n, x) => setV(o => ({ ...o, [n]: x }))} /><button className="btn btn-primary">{t('att.correct')}</button></form>
  </details>;
}

// ---------------- leave ----------------
function MyLeave() {
  const { t } = useI18n(); const fmt = useFormat();
  const bal = useRecord<any[]>('/me/hr/leave/balances'); const req = useRecord<any[]>('/me/hr/leave/requests');
  const [types, setTypes] = useState<any[]>([]); const [v, setV] = useState<Record<string, string>>({}); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState<string | null>(null);
  useEffect(() => { api<any[]>('GET', '/me/hr/leave/types').then(setTypes).catch(() => setTypes([])); }, []);
  const reload = useCallback(async () => { await Promise.all([bal.load(), req.load()]); }, [bal, req]);
  const set = (k: string) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(null); try { await api('POST', '/me/hr/leave/requests', { leaveTypeId: v.leaveTypeId, startDate: v.startDate, endDate: v.endDate, ...(v.reason?.trim() ? { reason: v.reason.trim() } : {}) }); setV({}); setOk(t('me.leave_sent')); await reload(); } catch (x) { setErr(x); } };
  const cancel = async (id: string) => { setErr(null); setOk(null); try { await api('POST', `/me/hr/leave/requests/${id}/cancel`); setOk(t('me.leave_cancelled')); await reload(); } catch (x) { setErr(x); } };
  return <div className="embedded">
    <h3>{t('lv.balances')}</h3><ErrorBox error={bal.error} />
    {bal.data && (bal.data.length === 0 ? <p className="muted small">{t('lv.no_tracked')}</p> : <table className="table"><thead><tr><th>{t('lv.type')}</th><th>{t('me.balance')}</th><th>{t('me.pending')}</th><th>{t('me.available')}</th></tr></thead>
      <tbody>{bal.data.map(b => <tr key={b.id} data-balance={b.code}><td>{b.name}</td><td>{b.balance}</td><td>{b.pending}</td><td><strong>{b.available}</strong></td></tr>)}</tbody></table>)}
    <form className="grid-form card" onSubmit={send} aria-label={t('me.request_leave')}>
      <h3 className="wide">{t('me.request_leave')}</h3><ErrorBox error={err} />{ok && <Notice kind="ok">{ok}</Notice>}
      <Field label={t('lv.type')}><select value={v.leaveTypeId ?? ''} onChange={set('leaveTypeId')} required><option value="">—</option>{types.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label={t('lv.from')}><input type="date" value={v.startDate ?? ''} onChange={set('startDate')} required /></Field>
      <Field label={t('lv.to')}><input type="date" value={v.endDate ?? ''} min={v.startDate} onChange={set('endDate')} required /></Field>
      <Field label={t('f.reason')}><input value={v.reason ?? ''} onChange={set('reason')} maxLength={500} /></Field>
      <p className="small muted wide">{t('me.leave_hint')}</p>
      <button className="btn btn-primary">{t('me.send_request')}</button>
    </form>
    <h3>{t('me.my_requests')}</h3><ErrorBox error={req.error} />
    {req.data && (req.data.length === 0 ? <p className="muted small">{t('me.no_requests')}</p> : <table className="table"><thead><tr><th>{t('lv.type')}</th><th>{t('lv.from')}</th><th>{t('lv.to')}</th><th>{t('lv.days_n')}</th><th>{t('f.status')}</th><th>{t('lv.note')}</th><th /></tr></thead>
      <tbody>{req.data.map(r => <tr key={r.id} data-request={r.id}><td>{r.type}</td><td>{fmt(r.start_date, 'date')}</td><td>{fmt(r.end_date, 'date')}</td><td>{r.days}</td><td>{fmt(r.status, enumOf('me.lst.', LEAVE_ST))}</td><td className="small">{r.decision_note}</td>
        <td>{['pending', 'approved'].includes(r.status) && <button className="btn btn-small btn-danger-ghost" onClick={() => cancel(r.id)}>{t('me.cancel_leave')}</button>}</td></tr>)}</tbody></table>)}
  </div>;
}

// ---------------- payslips ----------------
function Payslip({ id }: { id: string }) {
  const { t, has } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/me/hr/payslips/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <div className="payslip" data-payslip={id}>
    <Facts items={[['me.company', data.company], ['f.name', data.full_name], ['emp.no', <span dir="ltr">{data.employee_no}</span>], ['me.payslip_no', <span dir="ltr">{data.payslip_no}</span>], ['me.period', `${fmt(data.period_start, 'date')} → ${fmt(data.period_end, 'date')}`], ['prl.paid', `${fmt(data.paid_at, 'date')} · ${fmt(data.payment_method, enumOf('prl.method.', PAY_METHODS))}`]]} />
    <table className="table"><thead><tr><th>{t('prl.line')}</th><th>{t('prl.kind')}</th><th>{t('prl.amount')}</th></tr></thead>
      <tbody>{(data.lines ?? []).map((l: any, n: number) => <tr key={n}><td>{has(`prl.line.${l.code}`) ? t(`prl.line.${l.code}`) : l.label}</td><td>{fmt(l.kind, enumOf('ctr.kind.', ITEM_KIND))}</td><td>{l.kind === 'deduction' ? '−' : ''}{fmt(l.amount, 'money')}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={2}>{t('prl.gross')}</th><th>{fmt(data.gross, 'money')}</th></tr><tr><th colSpan={2}>{t('prl.deductions')}</th><th>{fmt(data.deductions_total, 'money')}</th></tr><tr><th colSpan={2}>{t('prl.net')}</th><th>{fmt(data.net, 'money')}</th></tr></tfoot></table>
    <button className="btn btn-small no-print" onClick={() => window.print()}>{t('me.print')}</button>
  </div>;
}
function MyPayslips() {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord<any[]>('/me/hr/payslips'); const [open, setOpen] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  if (data.length === 0) return <Notice>{t('me.no_payslips')}</Notice>;
  return <div className="embedded"><p className="small muted">{t('me.payslips_hint')}</p><ul className="list">{data.map(p => <li key={p.id} data-slip={p.id}><div className="approval-head"><strong dir="ltr">{String(p.period_start).slice(0, 7)}</strong><span>{fmt(p.net, 'money')}</span><span className="muted small" dir="ltr">{p.payslip_no}</span>
    <button className="btn btn-small" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>{t('prl.payslip')}</button></div>{open === p.id && <Payslip id={p.id} />}</li>)}</ul></div>;
}

// ---------------- contract ----------------
function MyContract({ profile }: { profile: any }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord('/me/hr/contract');
  return <div className="embedded">
    <Facts items={[['emp.no', <span dir="ltr">{profile.employee_no}</span>], ['emp.hire_date', fmt(profile.hire_date, 'date')], ['f.status', fmt(profile.status, enumOf('emp.st.', ['onboarding', 'active', 'terminated']))], ['emp.national_id', <span dir="ltr">{profile.national_id ?? '—'}</span>]]} />
    <ErrorBox error={error} />{!data && !error ? <Loading /> : data && (!data.contract ? <Notice>{t('me.no_contract')}</Notice> : <>
      <Facts items={[['ctr.type', fmt(data.contract.type, enumOf('ctr.type.', ['permanent', 'fixed_term', 'internship', 'part_time', 'other']))], ['ctr.start', fmt(data.contract.start_date, 'date')], ['ctr.end', fmt(data.contract.end_date, 'date')], ['ctr.base', fmt(data.contract.base_salary, 'money')], ['ctr.hours', data.contract.weekly_hours]]} />
      {(data.contract.items ?? []).length > 0 && <ul>{data.contract.items.map((i: any) => <li key={i.code}>{i.label}: {i.kind === 'deduction' ? '−' : '+'}{fmt(i.amount, 'money')}</li>)}</ul>}</>)}
    <Files purpose="employee_document" entityId={profile.id} canUpload={false} title="files.my_docs" />
    <p className="small muted">{t('me.contract_hint')}</p>
  </div>;
}
