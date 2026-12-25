import { useMemo, useState } from 'react';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { enumOf, Facts, FieldDef, opts, ResourceConfig, ResourcePage, toBody, useFormat, useRecord } from '../components/Resource';
import { Lookups, nameOf, useLookups } from './hr';

const RUN_ST = ['draft', 'calculated', 'reviewed', 'validated', 'approved', 'paid', 'cancelled'];
const PAY_METHODS = ['bank_transfer', 'cash', 'cheque'];
const RS_ST = ['draft', 'pending_approval', 'active', 'retired'];
const RULE_KIND = ['earning', 'deduction', 'employer_cost'];
const RULE_CALC = ['percent', 'fixed', 'brackets'];
const RULE_BASE = ['gross', 'base_salary'];
const ADJ_KIND = ['bonus', 'commission', 'deduction', 'reimbursement'];
const ADJ_ST = ['pending', 'approved', 'rejected'];
const ADV_ST = ['pending', 'active', 'rejected', 'settled'];
const VAR_FLAG = ['new_in_payroll', 'large_change'];
const reason5 = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 5, maxLength: 500 };
const note = { name: 'note', label: 'prl.note', type: 'text' as const, maxLength: 500 };
const month = (d: unknown) => (d ? String(d).slice(0, 7) : null);
const thisMonth = () => new Date().toISOString().slice(0, 7);

/** "30000 0" / "  10" per line -> [{upTo: 30000, rate: 0}, {upTo: null, rate: 10}]. A line with one number is the open top band. Returns null when a line cannot be read. */
export function parseBrackets(text: string): { upTo: number | null; rate: number }[] | null {
  const out: { upTo: number | null; rate: number }[] = [];
  for (const line of text.split('\n').map(l => l.trim()).filter(Boolean)) {
    const parts = line.split(/[\s;:|]+/).map(p => p.replace(',', '.'));
    if (parts.length > 2 || parts.some(p => !/^\d+(\.\d+)?$/.test(p))) return null;
    out.push(parts.length === 1 ? { upTo: null, rate: Number(parts[0]) } : { upTo: Number(parts[0]), rate: Number(parts[1]) });
  }
  return out;
}

// ---------------- runs ----------------
function Payslip({ runId, itemId }: { runId: string; itemId: string }) {
  const { t, has } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/payroll/runs/${runId}/items/${itemId}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <table className="table"><thead><tr><th>{t('prl.line')}</th><th>{t('prl.kind')}</th><th>{t('prl.amount')}</th><th>{t('prl.source')}</th></tr></thead>
    <tbody>{(data.lines ?? []).map((l: any) => <tr key={l.seq}><td>{has(`prl.line.${l.code}`) ? t(`prl.line.${l.code}`) : l.label}</td><td>{fmt(l.kind, enumOf('prl.kind.', RULE_KIND))}</td><td>{fmt(l.amount, 'money')}</td><td className="small muted">{l.source}</td></tr>)}</tbody></table>;
}
function Variance({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/payroll/runs/${id}/variance`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  if (!data.previousRunId) return <Notice>{t('prl.no_previous')}</Notice>;
  return <><p className="small muted">{t('prl.variance_hint', { n: data.thresholdPct })}</p><table className="table"><thead><tr><th>{t('f.name')}</th><th>{t('prl.previous_net')}</th><th>{t('prl.net')}</th><th>{t('prl.change')}</th><th /></tr></thead>
    <tbody>{data.employees.map((e: any) => <tr key={e.employee_no} className={e.flag ? 'flagged' : undefined}><td>{e.full_name}</td><td>{fmt(e.previous_net, 'money')}</td><td>{fmt(e.net, 'money')}</td><td dir="ltr">{e.changePct === null || e.changePct === undefined ? '—' : `${Number(e.changePct).toFixed(1)}%`}</td><td>{e.flag ? <span className="badge badge-warn">{fmt(e.flag, enumOf('prl.flag.', VAR_FLAG))}</span> : null}</td></tr>)}</tbody></table></>;
}
function TransferList({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord<any[]>(`/admin/payroll/runs/${id}/transfer-list`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <><p className="small muted">{t('prl.transfer_logged')}</p><table className="table"><thead><tr><th>{t('emp.no')}</th><th>{t('f.name')}</th><th>{t('emp.bank')}</th><th>{t('prl.net')}</th></tr></thead>
    <tbody>{data.map(r => <tr key={r.employee_no}><td dir="ltr">{r.employee_no}</td><td>{r.full_name}</td><td dir="ltr">{r.bank_account ?? <span className="badge badge-warn">{t('prl.no_bank')}</span>}</td><td>{fmt(r.net, 'money')}</td></tr>)}</tbody></table></>;
}
function RunDetail({ id }: { id: string }) {
  const { t, has } = useI18n(); const fmt = useFormat(); const { can } = useAuth(); const { data, error } = useRecord(`/admin/payroll/runs/${id}`);
  const [slip, setSlip] = useState<string | null>(null); const [extra, setExtra] = useState<'variance' | 'transfer' | null>(null);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  const who = (itemOrEmp: string) => data.items.find((i: any) => i.employee_id === itemOrEmp)?.full_name ?? '';
  return (
    <div>
      <Facts items={[['prl.period', <span dir="ltr">{month(data.period_start)}</span>], ['f.status', fmt(data.status, enumOf('prl.st.', RUN_ST))], ['prl.gross', fmt(data.total_gross, 'money')], ['prl.deductions', fmt(data.total_deductions, 'money')], ['prl.net', fmt(data.total_net, 'money')], ['prl.employer_cost', fmt(data.total_employer_cost, 'money')],
        ['prl.attendance_verified', fmt(data.attendance_verified_at, 'datetime')], ['prl.paid', data.paid_at ? `${fmt(data.paid_at, 'date')} · ${fmt(data.payment_method, enumOf('prl.method.', PAY_METHODS))} · ${data.payment_reference}` : '—']]} />
      {(data.warnings ?? []).length > 0 && <Notice kind="warn"><strong>{t('prl.warnings')}</strong><ul>{data.warnings.map((w: any, n: number) => { const code = typeof w === 'string' ? w : w.code; return <li key={n}>{has(`prl.warn.${code}`) ? t(`prl.warn.${code}`) : code}{w.employeeId ? ` · ${who(w.employeeId)}` : ''}</li>; })}</ul></Notice>}
      {data.items.length === 0 ? <p className="muted">{t('prl.not_calculated')}</p> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('emp.no')}</th><th>{t('f.name')}</th><th>{t('ctr.base')}</th><th>{t('prl.gross')}</th><th>{t('prl.deductions')}</th><th>{t('prl.net')}</th><th>{t('prl.employer_cost')}</th><th /></tr></thead>
        <tbody>{data.items.map((i: any) => [
          <tr key={i.id} data-item={i.id}><td dir="ltr">{i.employee_no}</td><td>{i.full_name}</td><td>{fmt(i.base_salary, 'money')}</td><td>{fmt(i.gross, 'money')}</td><td>{fmt(i.deductions_total, 'money')}</td><td><strong>{fmt(i.net, 'money')}</strong></td><td>{fmt(i.employer_cost, 'money')}</td>
            <td><button className="btn btn-small btn-ghost" aria-expanded={slip === i.id} onClick={() => setSlip(slip === i.id ? null : i.id)}>{t('prl.payslip')}</button></td></tr>,
          slip === i.id && <tr key={`${i.id}-lines`}><td colSpan={8}><Payslip runId={id} itemId={i.id} /></td></tr>,
        ])}</tbody></table></div>}
      <div className="row">
        <button className="btn btn-small" onClick={() => setExtra(extra === 'variance' ? null : 'variance')}>{t('prl.variance')}</button>
        {can('payroll.pay') && ['approved', 'paid'].includes(data.status) && <button className="btn btn-small" onClick={() => setExtra(extra === 'transfer' ? null : 'transfer')}>{t('prl.transfer_list')}</button>}
      </div>
      {extra === 'variance' && <Variance id={id} />}{extra === 'transfer' && <TransferList id={id} />}
      <h3>{t('ord.history')}</h3><ol className="timeline">{(data.events ?? []).map((e: any, n: number) => <li key={n}>{fmt(e.created_at, 'datetime')} · {has(`prl.step.${e.step}`) ? t(`prl.step.${e.step}`) : e.step}{e.note ? <span className="muted"> · {e.note}</span> : null}</li>)}</ol>
    </div>
  );
}
const status = (...s: string[]) => (r: any) => s.includes(r.status);
export const runsConfig: ResourceConfig = {
  title: 'prl.runs', intro: 'prl.runs_intro', path: '/admin/payroll/runs', rowKey: 'id', empty: 'prl.runs_empty', embedded: true,
  columns: [{ key: 'period_start', label: 'prl.period', ltr: true, get: r => month(r.period_start) }, { key: 'status', label: 'f.status', fmt: enumOf('prl.st.', RUN_ST) }, { key: 'total_gross', label: 'prl.gross', fmt: 'money' }, { key: 'total_deductions', label: 'prl.deductions', fmt: 'money' },
    { key: 'total_net', label: 'prl.net', fmt: 'money' }, { key: 'total_employer_cost', label: 'prl.employer_cost', fmt: 'money' }, { key: 'warnings', label: 'prl.warnings', fmt: 'number', get: r => (r.warnings ?? []).length }],
  detail: row => <RunDetail id={row.id} />,
  create: { label: 'prl.run_create', perm: ['payroll.prepare'], path: '/admin/payroll/runs', done: 'prl.run_created', fields: [{ name: 'period', label: 'prl.period', type: 'month', required: true }], body: v => ({ periodStart: `${v.period}-01` }) },
  actions: [
    { key: 'calculate', label: 'prl.calculate', perm: ['payroll.prepare'], when: status('draft', 'calculated'), method: 'POST', path: r => `/admin/payroll/runs/${r.id}/calculate`, done: 'prl.calculated' },
    { key: 'verify', label: 'prl.verify', perm: ['payroll.prepare'], when: r => r.status === 'calculated' && !r.attendance_verified_at, method: 'POST', path: r => `/admin/payroll/runs/${r.id}/verify-attendance`, done: 'prl.verified' },
    { key: 'review', label: 'prl.review', perm: ['payroll.review'], when: r => r.status === 'calculated' && !!r.attendance_verified_at, method: 'POST', path: r => `/admin/payroll/runs/${r.id}/review`, fields: [note], done: 'prl.reviewed' },
    { key: 'send_back', label: 'prl.send_back', perm: ['payroll.review'], when: status('reviewed'), method: 'POST', path: r => `/admin/payroll/runs/${r.id}/send-back`, fields: [reason5], done: 'prl.sent_back' },
    { key: 'validate', label: 'prl.validate', perm: ['payroll.validate'], when: status('reviewed'), method: 'POST', path: r => `/admin/payroll/runs/${r.id}/validate`, fields: [note], done: 'prl.validated' },
    { key: 'pay', label: 'prl.pay', perm: ['payroll.pay'], when: status('approved'), method: 'POST', path: r => `/admin/payroll/runs/${r.id}/pay`, done: 'prl.paid_done',
      fields: [{ name: 'method', label: 'prl.method', type: 'select', required: true, options: opts('prl.method.', PAY_METHODS) }, { name: 'reference', label: 'prl.reference', type: 'text', required: true, minLength: 3, maxLength: 100, ltr: true }, { name: 'paidOn', label: 'prl.paid_on', type: 'date', required: true }] },
    { key: 'cancel', label: 'prl.cancel', perm: ['payroll.prepare'], when: status('draft', 'calculated', 'reviewed'), method: 'POST', path: r => `/admin/payroll/runs/${r.id}/cancel`, fields: [reason5], done: 'prl.cancelled', danger: true },
  ],
};

// ---------------- rule sets ----------------
function Rules({ rules }: { rules: any[] }) {
  const { t } = useI18n(); const fmt = useFormat();
  if (rules.length === 0) return <p className="muted small">{t('rs.no_rules')}</p>;
  return <table className="table"><thead><tr><th>{t('rs.code')}</th><th>{t('rs.label')}</th><th>{t('prl.kind')}</th><th>{t('rs.calc')}</th><th>{t('rs.base')}</th><th>{t('rs.value')}</th><th>{t('rs.limits')}</th><th>{t('rs.legal_ref')}</th></tr></thead>
    <tbody>{rules.map(r => <tr key={r.seq}><td dir="ltr">{r.code}</td><td>{r.label}{r.statutory ? <span className="badge badge-muted">{t('rs.statutory')}</span> : null}</td><td>{fmt(r.kind, enumOf('prl.kind.', RULE_KIND))}</td><td>{fmt(r.calc, enumOf('rs.calc.', RULE_CALC))}</td><td>{fmt(r.base, enumOf('rs.base.', RULE_BASE))}</td>
      <td dir="ltr">{r.calc === 'brackets' ? (r.brackets ?? []).map((b: any) => `${b.upTo ?? '∞'}: ${b.rate}%`).join(' · ') : r.calc === 'percent' ? `${r.value}%` : fmt(r.value, 'money')}</td>
      <td dir="ltr">{[r.min_amount, r.max_amount].some(x => x !== null && x !== undefined) ? `${r.min_amount ?? '—'} … ${r.max_amount ?? '—'}` : '—'}</td><td className="small">{r.legal_reference ?? '—'}</td></tr>)}</tbody></table>;
}
const ruleFields: FieldDef[] = [
  { name: 'code', label: 'rs.code', type: 'text', required: true, maxLength: 41, ltr: true, hint: 'rs.code_hint' }, { name: 'label', label: 'rs.label', type: 'text', required: true, minLength: 2, maxLength: 100 },
  { name: 'kind', label: 'prl.kind', type: 'select', required: true, options: opts('prl.kind.', RULE_KIND) }, { name: 'calc', label: 'rs.calc', type: 'select', required: true, options: opts('rs.calc.', RULE_CALC) },
  { name: 'value', label: 'rs.value', type: 'number', min: 0, hint: 'rs.value_hint' }, { name: 'brackets', label: 'rs.brackets', type: 'textarea', hint: 'rs.brackets_hint', ltr: true },
  { name: 'baseFrom', label: 'rs.base', type: 'select', options: opts('rs.base.', RULE_BASE) }, { name: 'subtract', label: 'rs.subtract', type: 'text', ltr: true, hint: 'rs.subtract_hint' },
  { name: 'min', label: 'rs.min', type: 'number', min: 0 }, { name: 'max', label: 'rs.max', type: 'number', min: 0 },
  { name: 'statutory', label: 'rs.statutory', type: 'checkbox' }, { name: 'legalReference', label: 'rs.legal_ref', type: 'text', maxLength: 300, hint: 'rs.legal_ref_hint' },
];
export function ruleBody(v: Record<string, any>) {
  const plain = toBody(ruleFields.filter(f => !['brackets', 'subtract'].includes(f.name)), v);
  const out: Record<string, unknown> = { ...plain };
  if (v.calc === 'brackets') { const b = parseBrackets(String(v.brackets ?? '')); if (!b || b.length === 0) throw new ApiError(0, 'brackets_unreadable', ''); out.brackets = b; delete out.value; }
  const sub = String(v.subtract ?? '').split(/[\s,]+/).filter(Boolean); if (sub.length) out.subtract = sub;
  return out;
}
const ruleSetsConfig: ResourceConfig = {
  title: 'rs.title', intro: 'rs.intro', note: 'rs.no_rates', path: '/admin/payroll/rule-sets', rowKey: 'id', empty: 'rs.empty', embedded: true,
  columns: [{ key: 'name', label: 'f.name' }, { key: 'effective_from', label: 'rs.effective', fmt: 'date' }, { key: 'status', label: 'f.status', fmt: enumOf('rs.st.', RS_ST) }, { key: 'rules', label: 'rs.rules', fmt: 'number', get: r => (r.rules ?? []).length }, { key: 'legal_note', label: 'rs.legal_note' }],
  detail: row => <Rules rules={row.rules ?? []} />,
  create: { label: 'rs.create', perm: ['payroll.rules.manage'], path: '/admin/payroll/rule-sets', done: 'rs.created',
    fields: [{ name: 'name', label: 'f.name', type: 'text', required: true, minLength: 3, maxLength: 120 }, { name: 'effectiveFrom', label: 'rs.effective', type: 'date', required: true }, { name: 'legalNote', label: 'rs.legal_note', type: 'textarea', maxLength: 1000, hint: 'rs.legal_note_hint' }] },
  actions: [
    { key: 'rule', label: 'rs.add_rule', perm: ['payroll.rules.manage'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/payroll/rule-sets/${r.id}/rules`, fields: ruleFields, body: v => ruleBody(v), done: 'rs.rule_added' },
    { key: 'submit', label: 'rs.submit', perm: ['payroll.rules.manage'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/payroll/rule-sets/${r.id}/submit`, done: 'rs.submitted' },
    { key: 'retire', label: 'rs.retire', perm: ['payroll.rules.approve'], when: r => r.status === 'active', method: 'POST', path: r => `/admin/payroll/rule-sets/${r.id}/retire`, fields: [reason5], done: 'rs.retired', danger: true },
  ],
};

// ---------------- adjustments and advances ----------------
const employeeField = (lk: Lookups): FieldDef => ({ name: 'employeeId', label: 'prl.employee', type: 'select', required: true, options: lk.employees });
export const adjustmentsConfig = (lk: Lookups, period: string): ResourceConfig => ({
  title: 'adj.title', path: `/admin/payroll/adjustments?period=${period}-01`, rowKey: 'id', empty: 'adj.empty', embedded: true,
  columns: [{ key: 'employee', label: 'prl.employee', get: r => nameOf(lk.people, r.employee_id) }, { key: 'kind', label: 'prl.kind', fmt: enumOf('adj.kind.', ADJ_KIND) }, { key: 'label', label: 'rs.label' }, { key: 'amount', label: 'prl.amount', fmt: 'money' }, { key: 'status', label: 'f.status', fmt: enumOf('adj.st.', ADJ_ST) }],
  create: { label: 'adj.create', perm: ['payroll.prepare'], path: '/admin/payroll/adjustments', done: 'adj.created',
    fields: [employeeField(lk), { name: 'kind', label: 'prl.kind', type: 'select', required: true, options: opts('adj.kind.', ADJ_KIND) }, { name: 'label', label: 'rs.label', type: 'text', required: true, minLength: 3, maxLength: 150 }, { name: 'amount', label: 'prl.amount', type: 'number', required: true, min: 0.01 }],
    body: v => ({ ...toBody([employeeField(lk), { name: 'kind', label: '', type: 'select' }, { name: 'label', label: '', type: 'text' }, { name: 'amount', label: '', type: 'number' }], v), periodStart: `${period}-01` }) },
});
function Adjustments({ lk }: { lk: Lookups }) {
  const { t } = useI18n(); const [period, setPeriod] = useState(thisMonth()); const config = useMemo(() => adjustmentsConfig(lk, period), [lk, period]);
  return <div><Field label={t('prl.period')} hint={t('adj.hint')}><input type="month" value={period} onChange={e => e.target.value && setPeriod(e.target.value)} /></Field><ResourcePage config={config} /></div>;
}
const advancesConfig = (lk: Lookups): ResourceConfig => ({
  title: 'adv.title', intro: 'adv.intro', path: '/admin/payroll/advances', rowKey: 'id', empty: 'adv.empty', embedded: true,
  filters: lk.employees.length ? [{ name: 'employeeId', label: 'prl.employee', options: lk.people }] : [],
  columns: [{ key: 'employee', label: 'prl.employee', get: r => nameOf(lk.people, r.employee_id) }, { key: 'amount', label: 'prl.amount', fmt: 'money' }, { key: 'installment', label: 'adv.installment', fmt: 'money' }, { key: 'remaining', label: 'adv.remaining', fmt: 'money' }, { key: 'status', label: 'f.status', fmt: enumOf('adv.st.', ADV_ST) }, { key: 'reason', label: 'f.reason' }, { key: 'created_at', label: 'f.created', fmt: 'date' }],
  create: { label: 'adv.create', perm: ['payroll.prepare'], path: '/admin/payroll/advances', done: 'adv.created',
    fields: [employeeField(lk), { name: 'amount', label: 'prl.amount', type: 'number', required: true, min: 0.01 }, { name: 'installment', label: 'adv.installment', type: 'number', required: true, min: 0.01, hint: 'adv.installment_hint' }, reason5] },
});

export function PayrollPage() {
  const { t } = useI18n(); const { can } = useAuth(); const lk = useLookups({ employees: true });
  const adv = useMemo(() => advancesConfig(lk), [lk]);
  const tabs = [{ key: 'runs', title: t('prl.runs'), body: () => <ResourcePage config={runsConfig} /> }, { key: 'rules', title: t('rs.title'), body: () => <ResourcePage config={ruleSetsConfig} /> },
    { key: 'adjustments', title: t('adj.title'), body: () => <Adjustments lk={lk} /> }, { key: 'advances', title: t('adv.title'), body: () => <ResourcePage config={adv} /> }];
  return <Page title={t('prl.title')} intro={t('prl.intro')}>{can('payroll.read') ? <Tabs label={t('prl.title')} tabs={tabs} /> : null}</Page>;
}
