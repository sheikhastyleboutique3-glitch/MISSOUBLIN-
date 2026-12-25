import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { LOCALE, useI18n } from '../i18n';
import { ErrorBox, Field, formatValue, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { ResourcePage } from '../components/Resource';
import { JournalEntries, periodsConfig, Reports } from './finance';

interface Account { id: string; code: string; name: string; type: string; parent_id: string | null; allow_posting: boolean; active: boolean }
const TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'];

/** The accountant's set-up. No account, mapping or rate is pre-filled: what is entered here is what the books use. */
export function AccountingPage() {
  const { t } = useI18n(); const { can } = useAuth();
  const tabs = [
    { key: 'accounts', title: t('acc.tab.accounts'), body: () => <Accounts /> },
    { key: 'mappings', title: t('acc.tab.mappings'), body: () => <Mappings /> },
    { key: 'outbox', title: t('acc.tab.outbox'), body: () => <Outbox /> },
    { key: 'tb', title: t('acc.tab.tb'), body: () => <TrialBalance /> },
    { key: 'entries', title: t('je.title'), body: () => <JournalEntries /> },
    { key: 'reports', title: t('rep.title'), body: () => <Reports /> },
    { key: 'periods', title: t('per.title'), body: () => <ResourcePage config={periodsConfig} /> },
  ];
  return <Page title={t('acc.title')} intro={t('acc.intro')}>{can('accounting.read') ? <Tabs label={t('acc.title')} tabs={tabs} /> : null}</Page>;
}

function useAccounts() {
  const [rows, setRows] = useState<Account[] | null>(null); const [error, setError] = useState<unknown>(null);
  const load = useCallback(async () => { try { setRows(await api('GET', '/admin/finance/accounts')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);
  return { rows, error, load };
}

function Accounts() {
  const { t } = useI18n(); const { can } = useAuth(); const { rows, error, load } = useAccounts();
  const [f, setF] = useState({ code: '', name: '', type: 'asset', parentId: '', allowPosting: true });
  const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState<string | null>(null);
  const manage = can('accounting.manage');
  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setOk(null);
    const code = f.code.trim();
    try { await api('POST', '/admin/finance/accounts', { code, name: f.name.trim(), type: f.type, parentId: f.parentId || undefined, allowPosting: f.allowPosting }); setOk(t('acc.created', { code })); setF({ ...f, code: '', name: '' }); await load(); } catch (x) { setErr(x); }
  };
  const toggle = async (a: Account) => { setErr(null); setOk(null); try { await api('PATCH', `/admin/finance/accounts/${a.id}/active`, { active: !a.active }); await load(); } catch (x) { setErr(x); } };
  return (
    <div className="stack">
      <Notice>{t('acc.accounts.note')}</Notice>
      <ErrorBox error={error} /><ErrorBox error={err} />{ok && <Notice kind="ok">{ok}</Notice>}
      {manage && (
        <form className="card grid-form" onSubmit={create} aria-label={t('acc.new')}>
          <h2>{t('acc.new')}</h2>
          <Field label={t('acc.code')}><input value={f.code} onChange={e => setF({ ...f, code: e.target.value })} required maxLength={20} dir="ltr" /></Field>
          <Field label={t('acc.name')}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={150} /></Field>
          <Field label={t('acc.type')}><select value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>{TYPES.map(x => <option key={x} value={x}>{t(`acc.type.${x}`)}</option>)}</select></Field>
          <Field label={t('acc.parent')}><select value={f.parentId} onChange={e => setF({ ...f, parentId: e.target.value })}><option value="">{t('acc.no_parent')}</option>{rows?.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></Field>
          <label className="check"><input type="checkbox" checked={f.allowPosting} onChange={e => setF({ ...f, allowPosting: e.target.checked })} /> {t('acc.allow_posting')}</label>
          <button className="btn btn-primary">{t('acc.create')}</button>
        </form>
      )}
      {!rows && !error && <Loading />}
      {rows && rows.length === 0 && <Notice kind="warn">{t('acc.none')}</Notice>}
      {rows && rows.length > 0 && (
        <table className="table"><thead><tr><th>{t('acc.code')}</th><th>{t('acc.name')}</th><th>{t('acc.type')}</th><th>{t('acc.posting')}</th><th>{t('acc.status')}</th>{manage && <th />}</tr></thead>
          <tbody>{rows.map(a => (
            <tr key={a.id} data-code={a.code} className={a.active ? '' : 'inactive'}>
              <td dir="ltr">{a.code}</td><td>{a.name}</td><td>{t(`acc.type.${a.type}`)}</td>
              <td>{a.allow_posting ? t('acc.posting.yes') : t('acc.posting.no')}</td><td>{a.active ? t('acc.active') : t('acc.inactive')}</td>
              {manage && <td><button className="btn btn-small" onClick={() => toggle(a)}>{a.active ? t('acc.deactivate') : t('acc.activate')}</button></td>}
            </tr>))}</tbody>
        </table>
      )}
    </div>
  );
}

function Mappings() {
  const { t, has } = useI18n(); const { can } = useAuth(); const { rows: accounts } = useAccounts();
  const [maps, setMaps] = useState<{ key: string; account: { code: string; name: string } | null }[] | null>(null);
  const [error, setError] = useState<unknown>(null); const [rowErr, setRowErr] = useState<Record<string, unknown>>({}); const [choice, setChoice] = useState<Record<string, string>>({});
  const load = useCallback(async () => { try { setMaps(await api('GET', '/admin/finance/mappings')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const manage = can('accounting.manage');
  const save = async (key: string) => { setRowErr(x => ({ ...x, [key]: null })); try { await api('PUT', `/admin/finance/mappings/${key}`, { accountId: choice[key] }); setChoice(c => ({ ...c, [key]: '' })); await load(); } catch (e) { setRowErr(x => ({ ...x, [key]: e })); } };
  const postable = (accounts ?? []).filter(a => a.active && a.allow_posting);
  const missing = maps?.filter(m => !m.account).length ?? 0;
  return (
    <div className="stack">
      <Notice>{t('acc.map.note')}</Notice>
      <ErrorBox error={error} />
      {maps && <Notice kind={missing ? 'warn' : 'ok'}>{missing ? t('acc.map.missing', { n: missing }) : t('acc.map.complete')}</Notice>}
      {!maps && !error && <Loading />}
      {maps && (
        <table className="table"><thead><tr><th>{t('acc.map.meaning')}</th><th>{t('acc.map.account')}</th>{manage && <th>{t('acc.map.change')}</th>}</tr></thead>
          <tbody>{maps.map(m => (
            <tr key={m.key} data-key={m.key}>
              <td><div>{has(`map.${m.key}`) ? t(`map.${m.key}`) : m.key}</div><code className="muted small" dir="ltr">{m.key}</code></td>
              <td>{m.account ? <span dir="auto">{m.account.code} · {m.account.name}</span> : <span className="badge badge-warn">{t('acc.map.not_set')}</span>}</td>
              {manage && <td><div className="row">
                <select aria-label={t('acc.map.change')} value={choice[m.key] ?? ''} onChange={e => setChoice(c => ({ ...c, [m.key]: e.target.value }))}><option value="">—</option>{postable.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
                <button className="btn btn-small" disabled={!choice[m.key]} onClick={() => save(m.key)}>{t('common.save')}</button></div><ErrorBox error={rowErr[m.key]} /></td>}
            </tr>))}</tbody>
        </table>
      )}
    </div>
  );
}

interface Event { id: string; type: string; ref_id: string; status: string; blocked_reason: string | null; created_at: string; processed_at: string | null }
function Outbox() {
  const { t, has, lang } = useI18n(); const { can } = useAuth();
  const [rows, setRows] = useState<Event[] | null>(null); const [error, setError] = useState<unknown>(null); const [result, setResult] = useState<{ posted: number; blocked: number } | null>(null);
  const load = useCallback(async () => { try { const all: Event[] = await api('GET', '/admin/finance/outbox'); setRows(all.filter(e => e.status !== 'posted')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const run = async () => { setError(null); setResult(null); try { setResult(await api('POST', '/admin/finance/outbox/process')); await load(); } catch (e) { setError(e); } };
  /** "accounting_not_configured:inventory_asset" -> "Account not chosen for: Inventory" */
  const reason = (r: string | null) => {
    if (!r) return '';
    const [code, key] = r.split(':');
    if (code === 'accounting_not_configured' && key) return t('ob.reason.accounting_not_configured', { what: has(`map.${key}`) ? t(`map.${key}`) : key });
    return has(`ob.reason.${code}`) ? t(`ob.reason.${code}`) : r;
  };
  return (
    <div className="stack">
      <Notice>{t('ob.note')}</Notice>
      <ErrorBox error={error} />
      {result && <Notice kind={result.blocked ? 'warn' : 'ok'}>{t('ob.result', { posted: result.posted, blocked: result.blocked })}</Notice>}
      {can('accounting.post') && <div><button className="btn btn-primary" onClick={run}>{t('ob.process')}</button></div>}
      {!rows && !error && <Loading />}
      {rows && rows.length === 0 && <Notice kind="ok">{t('ob.empty')}</Notice>}
      {rows && rows.length > 0 && (
        <table className="table"><thead><tr><th>{t('ob.event')}</th><th>{t('ob.status')}</th><th>{t('ob.reason')}</th><th>{t('ob.since')}</th></tr></thead>
          <tbody>{rows.map(e => (
            <tr key={e.id} data-id={e.id}>
              <td>{has(`ob.type.${e.type}`) ? t(`ob.type.${e.type}`) : e.type}</td>
              <td><span className={e.status === 'blocked' ? 'badge badge-warn' : 'badge badge-muted'}>{t(`ob.status.${e.status}`)}</span></td>
              <td>{reason(e.blocked_reason)}</td><td>{new Date(e.created_at).toLocaleString(LOCALE[lang])}</td>
            </tr>))}</tbody>
        </table>
      )}
    </div>
  );
}

function TrialBalance() {
  const { t, lang } = useI18n();
  const today = new Date().toISOString().slice(0, 10), first = `${today.slice(0, 7)}-01`;
  const [from, setFrom] = useState(first); const [to, setTo] = useState(today);
  const [data, setData] = useState<any>(null); const [error, setError] = useState<unknown>(null);
  const load = useCallback(async (f: string, tt: string) => { setError(null); try { setData(await api('GET', `/admin/finance/reports/trial-balance?from=${f}&to=${tt}`)); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(first, today); }, [load, first, today]);
  const fmt = (v: string) => formatValue(v, 'DZD', LOCALE[lang], t);
  const balanced = data && data.totals.debit === data.totals.credit;
  return (
    <div className="stack">
      <form className="period" onSubmit={e => { e.preventDefault(); load(from, to); }}>
        <Field label={t('dash.from')}><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
        <Field label={t('dash.to')}><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
        <button className="btn">{t('dash.apply')}</button>
      </form>
      <ErrorBox error={error} />
      {data && <Notice kind={balanced ? 'ok' : 'warn'}>{balanced ? t('tb.balanced') : t('tb.unbalanced')}</Notice>}
      {data && data.rows.length === 0 && <Notice>{t('tb.empty')}</Notice>}
      {data && data.rows.length > 0 && (
        <table className="table"><thead><tr><th>{t('acc.code')}</th><th>{t('acc.name')}</th><th>{t('tb.opening')}</th><th>{t('tb.debit')}</th><th>{t('tb.credit')}</th><th>{t('tb.closing')}</th></tr></thead>
          <tbody>{data.rows.map((r: any) => <tr key={r.code}><td dir="ltr">{r.code}</td><td>{r.name}</td><td>{fmt(r.opening)}</td><td>{fmt(r.debit)}</td><td>{fmt(r.credit)}</td><td>{fmt(r.closing)}</td></tr>)}</tbody>
          <tfoot><tr><th colSpan={2}>{t('tb.totals')}</th><th>{fmt(data.totals.openingNet)}</th><th>{fmt(data.totals.debit)}</th><th>{fmt(data.totals.credit)}</th><th>{fmt(data.totals.closingNet)}</th></tr></tfoot>
        </table>
      )}
      <p className="muted small">{t('tb.note')}</p>
    </div>
  );
}
