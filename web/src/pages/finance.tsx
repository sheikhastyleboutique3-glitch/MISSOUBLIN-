import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';
import { enumOf, Facts, FieldDef, opts, Opt, ResourceConfig, ResourcePage, useFormat, useRecord } from '../components/Resource';

const ENTRY_ST = ['draft', 'posted'];
const PERIOD_ST = ['open', 'closed'];
const SESSION_ST = ['open', 'closed', 'pending_review', 'reviewed'];
const MOVE_KIND = ['receipt', 'payment'];
const SETTLE_ST = ['draft', 'pending_approval', 'approved', 'paid', 'cancelled'];
const PAY_METHOD = ['cash', 'bank'];
const BORNE_BY = ['company', 'merchant'];
const M_ADJ = ['credit', 'debit', 'fee'];
const D_ADJ = ['bonus', 'deduction'];
const REPORTS = ['ledger', 'pl', 'bs', 'cf'];
const reason5 = { name: 'reason', label: 'f.reason', type: 'text' as const, required: true, minLength: 5, maxLength: 300 };
const today = () => new Date().toISOString().slice(0, 10);
const raw = (value: string, l: string): Opt => ({ value, l, raw: true });

// ---------------- pickers ----------------
/** Accounts that accept postings (codes and names, no balances), loaded when `on` is true. */
function usePostable(on: boolean) {
  const [list, setList] = useState<Opt[]>([]);
  useEffect(() => { if (on) api<any[]>('GET', '/admin/finance/accounts/postable').then(r => setList(r.map(a => raw(a.id, `${a.code} · ${a.name}`)))).catch(() => setList([])); }, [on]);
  return list;
}
/** Where money really is: the ledger accounts of the cash registers and bank accounts. Payments can only come from these. */
function useMoneySources(on: boolean) {
  const [s, setS] = useState<{ registers: any[]; banks: any[]; sources: Opt[] }>({ registers: [], banks: [], sources: [] });
  const load = useCallback(async () => {
    if (!on) return;
    const [r, b] = await Promise.all([api<any[]>('GET', '/admin/finance/registers').catch(() => []), api<any[]>('GET', '/admin/finance/banks').catch(() => [])]);
    setS({ registers: r, banks: b, sources: [...r.map(x => raw(x.account_id, `💵 ${x.name}`)), ...b.map(x => raw(x.account_id, `🏦 ${x.name}`))] });
  }, [on]);
  useEffect(() => { load(); }, [load]);
  return { ...s, reload: load };
}

// ---------------- journal entries ----------------
type Line = { accountId: string; debit: string; credit: string; memo: string };
const blank = (): Line => ({ accountId: '', debit: '', credit: '', memo: '' });
const cents = (v: string) => Math.round((Number(String(v).replace(',', '.')) || 0) * 100);
/** Request body for a manual entry. Empty amounts are left out so the server judges each line on what was typed. */
export function entryBody(date: string, memo: string, lines: Line[]) {
  return { date, memo: memo.trim(), lines: lines.map(l => ({ accountId: l.accountId, ...(l.debit !== '' ? { debit: Number(l.debit.replace(',', '.')) } : {}), ...(l.credit !== '' ? { credit: Number(l.credit.replace(',', '.')) } : {}), ...(l.memo.trim() ? { memo: l.memo.trim() } : {}) })) };
}
function ManualEntry({ accounts, onDone }: { accounts: Opt[]; onDone: () => void }) {
  const { t } = useI18n(); const fmt = useFormat();
  const [date, setDate] = useState(today()); const [memo, setMemo] = useState(''); const [lines, setLines] = useState<Line[]>([blank(), blank()]); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  const set = (i: number, k: keyof Line, v: string) => setLines(ls => ls.map((l, n) => (n === i ? { ...l, [k]: v } : l)));
  const dr = lines.reduce((s, l) => s + cents(l.debit), 0), cr = lines.reduce((s, l) => s + cents(l.credit), 0);
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', '/admin/finance/entries', entryBody(date, memo, lines)); setMemo(''); setLines([blank(), blank()]); setOk(true); onDone(); } catch (x) { setErr(x); } };
  return (
    <details className="card"><summary><strong>{t('je.new')}</strong></summary>
      <form onSubmit={send} aria-label={t('je.new')}>
        <ErrorBox error={err} />{ok && <Notice kind="ok">{t('je.created')}</Notice>}
        <p className="small muted">{t('je.new_hint')}</p>
        <div className="grid-form"><Field label={t('je.date')}><input type="date" value={date} onChange={e => setDate(e.target.value)} required /></Field><Field label={t('je.memo')}><input value={memo} onChange={e => setMemo(e.target.value)} required minLength={3} maxLength={300} /></Field></div>
        <table className="table"><thead><tr><th>{t('je.account')}</th><th>{t('tb.debit')}</th><th>{t('tb.credit')}</th><th>{t('je.line_memo')}</th><th /></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i} data-line={i}>
            <td><select aria-label={`${t('je.account')} ${i + 1}`} value={l.accountId} onChange={e => set(i, 'accountId', e.target.value)} required><option value="">—</option>{accounts.map(a => <option key={a.value} value={a.value}>{a.l}</option>)}</select></td>
            <td><input aria-label={`${t('tb.debit')} ${i + 1}`} type="number" step="0.01" min={0} value={l.debit} onChange={e => set(i, 'debit', e.target.value)} /></td>
            <td><input aria-label={`${t('tb.credit')} ${i + 1}`} type="number" step="0.01" min={0} value={l.credit} onChange={e => set(i, 'credit', e.target.value)} /></td>
            <td><input aria-label={`${t('je.line_memo')} ${i + 1}`} value={l.memo} onChange={e => set(i, 'memo', e.target.value)} maxLength={200} /></td>
            <td>{lines.length > 2 && <button type="button" className="btn btn-small btn-ghost" onClick={() => setLines(ls => ls.filter((_, n) => n !== i))}>{t('ctr.item_remove')}</button>}</td></tr>)}</tbody>
          <tfoot><tr><th>{t('tb.totals')}</th><th>{fmt((dr / 100).toFixed(2), 'money')}</th><th>{fmt((cr / 100).toFixed(2), 'money')}</th><th colSpan={2}>{dr === cr ? <span className="badge">{t('je.balanced')}</span> : <span className="badge badge-warn">{t('je.difference', { n: fmt((Math.abs(dr - cr) / 100).toFixed(2), 'money') })}</span>}</th></tr></tfoot>
        </table>
        <div className="row"><button type="button" className="btn btn-small" onClick={() => setLines(ls => [...ls, blank()])}>{t('ctr.item_add')}</button><button className="btn btn-primary">{t('je.save')}</button></div>
      </form>
    </details>
  );
}
function EntryDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/finance/entries/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <table className="table"><thead><tr><th>{t('acc.code')}</th><th>{t('acc.name')}</th><th>{t('tb.debit')}</th><th>{t('tb.credit')}</th><th>{t('je.line_memo')}</th></tr></thead>
    <tbody>{(data.lines ?? []).map((l: any) => <tr key={l.line_no}><td dir="ltr">{l.code}</td><td>{l.name}</td><td>{Number(l.debit) ? fmt(l.debit, 'money') : ''}</td><td>{Number(l.credit) ? fmt(l.credit, 'money') : ''}</td><td className="small">{l.memo}</td></tr>)}</tbody></table>;
}
export const entriesConfig: ResourceConfig = {
  title: 'je.title', intro: 'je.intro', path: '/admin/finance/entries', rowKey: 'id', empty: 'je.empty', embedded: true,
  filters: [{ name: 'status', label: 'f.status', options: opts('je.st.', ENTRY_ST) }],
  columns: [{ key: 'entry_no', label: 'je.no', ltr: true }, { key: 'entry_date', label: 'je.date', fmt: 'date' }, { key: 'status', label: 'f.status', fmt: enumOf('je.st.', ENTRY_ST) }, { key: 'source_type', label: 'je.source' }, { key: 'memo', label: 'je.memo' },
    { key: 'reversal', label: 'je.reversal', get: r => (r.reversed_by_entry_id ? 'je.reversed' : r.reverses_entry_id ? 'je.is_reversal' : null), fmt: 'enum:' }],
  detail: row => <EntryDetail id={row.id} />,
  actions: [
    { key: 'post', label: 'je.post', perm: ['accounting.post'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/finance/entries/${r.id}/post`, done: 'je.posted' },
    { key: 'delete', label: 'je.delete', perm: ['accounting.entry'], when: r => r.status === 'draft', method: 'DELETE', path: r => `/admin/finance/entries/${r.id}`, done: 'je.deleted', danger: true },
    { key: 'reverse', label: 'je.reverse', perm: ['accounting.post'], when: r => r.status === 'posted' && !r.reversed_by_entry_id && !r.reverses_entry_id, method: 'POST', path: r => `/admin/finance/entries/${r.id}/reverse`, done: 'je.reversed_done', danger: true,
      fields: [{ name: 'date', label: 'je.reverse_date', type: 'date', required: true, initial: () => today() }, reason5] },
  ],
};
export function JournalEntries() {
  const { can } = useAuth(); const accounts = usePostable(can('accounting.entry')); const [n, setN] = useState(0);
  return <div>{can('accounting.entry') && <ManualEntry accounts={accounts} onDone={() => setN(x => x + 1)} />}<ResourcePage key={n} config={entriesConfig} /></div>;
}
export const periodsConfig: ResourceConfig = {
  title: 'per.title', intro: 'per.intro', path: '/admin/finance/periods', rowKey: 'id', empty: 'per.empty', embedded: true,
  columns: [{ key: 'start_date', label: 'per.start', fmt: 'date' }, { key: 'end_date', label: 'per.end', fmt: 'date' }, { key: 'status', label: 'f.status', fmt: enumOf('per.st.', PERIOD_ST) }],
  actions: [{ key: 'close', label: 'per.close', perm: ['accounting.close'], when: r => r.status === 'open', method: 'POST', path: r => `/admin/finance/periods/${String(r.start_date).slice(0, 10)}/close`, done: 'per.closed', danger: true }],
};

// ---------------- reports ----------------
function Amounts({ title, rows, total }: { title: string; rows: any[]; total?: string }) {
  const { t } = useI18n(); const fmt = useFormat();
  return <div><h3>{t(title)}</h3>{rows.length === 0 ? <p className="muted small">{t('rep.nothing')}</p> : <table className="table"><tbody>{rows.map((r: any) => <tr key={r.code}><td dir="ltr">{r.code}</td><td>{r.name}</td><td>{fmt(r.amount, 'money')}</td></tr>)}</tbody>
    {total !== undefined && <tfoot><tr><th colSpan={2}>{t('tb.totals')}</th><th>{fmt(total, 'money')}</th></tr></tfoot>}</table>}</div>;
}
export function Reports() {
  const { t } = useI18n(); const fmt = useFormat(); const accounts = usePostable(true);
  const [kind, setKind] = useState('pl'); const [from, setFrom] = useState(`${today().slice(0, 7)}-01`); const [to, setTo] = useState(today()); const [account, setAccount] = useState('');
  const [data, setData] = useState<any>(null); const [err, setErr] = useState<unknown>(null);
  const run = async (e?: FormEvent) => {
    e?.preventDefault(); setErr(null); setData(null);
    const path = kind === 'ledger' ? `/admin/finance/reports/ledger/${account}?from=${from}&to=${to}` : kind === 'pl' ? `/admin/finance/reports/profit-loss?from=${from}&to=${to}` : kind === 'bs' ? `/admin/finance/reports/balance-sheet?asOf=${to}` : `/admin/finance/reports/cash-flow?from=${from}&to=${to}`;
    try { setData({ kind, body: await api('GET', path) }); } catch (x) { setErr(x); }
  };
  let body: ReactNode = null;
  if (data?.kind === 'pl') body = <><Amounts title="rep.revenue" rows={data.body.revenue} total={data.body.totalRevenue} /><Amounts title="rep.expenses" rows={data.body.expenses} total={data.body.totalExpenses} /><Facts items={[['rep.result', fmt(data.body.result, 'money')]]} /></>;
  if (data?.kind === 'bs') body = <><Notice kind={data.body.balanced ? 'ok' : 'warn'}>{t(data.body.balanced ? 'rep.bs_balanced' : 'rep.bs_unbalanced')}</Notice><div className="columns-2"><Amounts title="rep.assets" rows={data.body.assets} total={data.body.totalAssets} /><div><Amounts title="rep.liabilities" rows={data.body.liabilities} /><Amounts title="rep.equity" rows={data.body.equity} /><Facts items={[['rep.current_result', fmt(data.body.currentResult, 'money')], ['rep.total_le', fmt(data.body.totalLiabilitiesAndEquity, 'money')]]} /></div></div></>;
  if (data?.kind === 'cf') body = <><table className="table"><thead><tr><th>{t('je.source')}</th><th>{t('rep.inflow')}</th><th>{t('rep.outflow')}</th><th>{t('rep.net')}</th></tr></thead><tbody>{data.body.bySource.map((r: any) => <tr key={r.source_type ?? 'manual'}><td>{r.source_type ?? t('rep.manual')}</td><td>{fmt(r.inflow, 'money')}</td><td>{fmt(r.outflow, 'money')}</td><td>{fmt(r.net, 'money')}</td></tr>)}</tbody></table><Facts items={[['rep.net_change', fmt(data.body.netChange, 'money')]]} /><p className="small muted">{t('rep.cf_note')}</p></>;
  if (data?.kind === 'ledger') body = <><Facts items={[['rep.opening', fmt(data.body.opening, 'money')], ['rep.closing', fmt(data.body.closing, 'money')]]} />{data.body.lines.length === 0 ? <p className="muted small">{t('rep.nothing')}</p> : <table className="table"><thead><tr><th>{t('je.date')}</th><th>{t('je.no')}</th><th>{t('je.memo')}</th><th>{t('tb.debit')}</th><th>{t('tb.credit')}</th><th>{t('rep.balance')}</th></tr></thead>
    <tbody>{data.body.lines.map((l: any, n: number) => <tr key={n}><td>{fmt(l.entry_date, 'date')}</td><td dir="ltr">{l.entry_no}</td><td>{l.line_memo || l.memo}</td><td>{Number(l.debit) ? fmt(l.debit, 'money') : ''}</td><td>{Number(l.credit) ? fmt(l.credit, 'money') : ''}</td><td>{fmt(l.balance, 'money')}</td></tr>)}</tbody></table>}</>;
  return (
    <div className="embedded">
      <form className="period" onSubmit={run} aria-label={t('rep.title')}>
        <Field label={t('rep.kind')}><select value={kind} onChange={e => { setKind(e.target.value); setData(null); }}>{opts('rep.k.', REPORTS).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select></Field>
        {kind === 'ledger' && <Field label={t('je.account')}><select value={account} onChange={e => setAccount(e.target.value)} required><option value="">—</option>{accounts.map(a => <option key={a.value} value={a.value}>{a.l}</option>)}</select></Field>}
        {kind !== 'bs' && <Field label={t('dash.from')}><input type="date" value={from} onChange={e => setFrom(e.target.value)} required /></Field>}
        <Field label={kind === 'bs' ? t('rep.as_of') : t('dash.to')}><input type="date" value={to} onChange={e => setTo(e.target.value)} required /></Field>
        <button className="btn">{t('rep.show')}</button>
      </form>
      <ErrorBox error={err} />{body}
      <p className="muted small">{t('rep.posted_only')}</p>
    </div>
  );
}

// ---------------- treasury ----------------
function BankDetail({ bank }: { bank: any }) {
  const { t } = useI18n(); const fmt = useFormat(); const { can } = useAuth();
  const { data, error, load } = useRecord(`/admin/finance/banks/${bank.id}/reconciliation`);
  const [csv, setCsv] = useState(''); const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<unknown>(null); const [pick, setPick] = useState<Record<string, string>>({});
  const doit = async (f: () => Promise<string>) => { setErr(null); setMsg(null); try { setMsg(await f()); await load(); } catch (x) { setErr(x); } };
  const importRows = (e: FormEvent) => { e.preventDefault(); doit(async () => { const rows = parseStatement(csv); if (!rows) throw new ApiError(0, 'statement_unreadable', ''); const r = await api<any>('POST', `/admin/finance/banks/${bank.id}/transactions`, { rows }); setCsv(''); return t('bank.imported', { added: r.added, skipped: r.skipped }); }); };
  const auto = () => doit(async () => { const r = await api<any>('POST', `/admin/finance/banks/${bank.id}/auto-match`); return t('bank.auto_done', { matched: r.matched, left: r.left }); });
  const match = (txId: string) => doit(async () => { await api('POST', `/admin/finance/bank-transactions/${txId}/match`, { lineId: pick[txId] }); return t('bank.matched'); });
  const bankWork = can('treasury.bank');
  return (
    <div>
      <ErrorBox error={error ?? err} />{msg && <Notice kind="ok">{msg}</Notice>}
      {!data && !error ? <Loading /> : data && <>
        <Facts items={[['bank.ledger_balance', fmt(data.ledgerBalance, 'money')], ['bank.statement_total', fmt(data.statementTotal, 'money')], ['bank.explained', fmt(data.explained, 'bool')]]} />
        <p className="small muted">{t('bank.statement_note')}</p>
        <div className="columns-2">
          <div><h3>{t('bank.unmatched_statement')}</h3>{data.unmatchedStatement.length === 0 ? <p className="muted small">{t('rep.nothing')}</p> : <ul className="list">{data.unmatchedStatement.map((s: any) => <li key={s.id} data-tx={s.id}>
            <div>{fmt(s.tx_date, 'date')} · <strong>{fmt(s.amount, 'money')}</strong> · {s.description}</div>
            {bankWork && <div className="row"><select aria-label={t('bank.match_with')} value={pick[s.id] ?? ''} onChange={e => setPick(p => ({ ...p, [s.id]: e.target.value }))}><option value="">—</option>{data.unmatchedLedger.map((l: any) => <option key={l.id} value={l.id}>{String(l.entry_date).slice(0, 10)} · {l.entry_no} · {l.amount}</option>)}</select>
              <button className="btn btn-small" disabled={!pick[s.id]} onClick={() => match(s.id)}>{t('bank.match')}</button></div>}</li>)}</ul>}</div>
          <div><h3>{t('bank.unmatched_ledger')}</h3>{data.unmatchedLedger.length === 0 ? <p className="muted small">{t('rep.nothing')}</p> : <ul>{data.unmatchedLedger.map((l: any) => <li key={l.id}>{fmt(l.entry_date, 'date')} · <span dir="ltr">{l.entry_no}</span> · {fmt(l.amount, 'money')} · {l.memo}</li>)}</ul>}</div>
        </div>
      </>}
      {bankWork && <div className="row"><button className="btn btn-small" onClick={auto}>{t('bank.auto')}</button></div>}
      {bankWork && <form className="subform" onSubmit={importRows} aria-label={t('bank.import')}><Field label={t('bank.import')} hint={t('bank.import_hint')}><textarea dir="ltr" rows={4} value={csv} onChange={e => setCsv(e.target.value)} required /></Field><button className="btn">{t('bank.import')}</button></form>}
    </div>
  );
}
/** "2026-03-01;-1500.00;Loyer mars;VIR123" per line (comma or tab also accepted between fields). Returns null if any line is not readable. */
export function parseStatement(text: string): { date: string; amount: number; description: string; reference?: string }[] | null {
  const out = [];
  for (const line of text.split('\n').map(l => l.trim()).filter(Boolean)) {
    const p = line.split(/[;\t]/).map(x => x.trim());
    if (p.length < 3 || !/^\d{4}-\d{2}-\d{2}$/.test(p[0]) || !/^-?\d+(\.\d{1,2})?$/.test(p[1].replace(/\s/g, '').replace(',', '.')) || !p[2]) return null;
    out.push({ date: p[0], amount: Number(p[1].replace(/\s/g, '').replace(',', '.')), description: p[2], ...(p[3] ? { reference: p[3] } : {}) });
  }
  return out.length ? out : null;
}

export function TreasuryPage() {
  const { t } = useI18n(); const { can } = useAuth();
  const accounts = usePostable(can('treasury.cash', 'treasury.manage', 'refunds.pay')); const money = useMoneySources(can('treasury.read', 'refunds.pay'));
  const configs = useMemo(() => {
    const registers: ResourceConfig = {
      title: 'reg.title', intro: 'reg.intro', path: '/admin/finance/registers', rowKey: 'id', empty: 'reg.empty', embedded: true,
      columns: [{ key: 'name', label: 'f.name' }, { key: 'balance', label: 'reg.balance', fmt: 'money' }],
      create: { label: 'reg.create', perm: ['treasury.manage'], path: '/admin/finance/registers', done: 'reg.created', fields: [{ name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 80 }, { name: 'accountId', label: 'reg.account', type: 'select', required: true, options: accounts, hint: 'reg.account_hint' }] },
      actions: [{ key: 'open', label: 'ses.open', perm: ['treasury.cash'], method: 'POST', path: r => `/admin/finance/registers/${r.id}/sessions`, done: 'ses.opened' }],
    };
    const sessions: ResourceConfig = {
      title: 'ses.title', intro: 'ses.intro', path: '/admin/finance/sessions', rowKey: 'id', empty: 'ses.empty', embedded: true,
      filters: [{ name: 'status', label: 'f.status', options: opts('ses.st.', SESSION_ST) }],
      columns: [{ key: 'register', label: 'reg.name' }, { key: 'status', label: 'f.status', fmt: enumOf('ses.st.', SESSION_ST) }, { key: 'opening_float', label: 'ses.opening', fmt: 'money' }, { key: 'expected_amount', label: 'ses.expected', fmt: 'money' }, { key: 'counted_amount', label: 'ses.counted', fmt: 'money' }, { key: 'difference', label: 'ses.difference', fmt: 'money' }, { key: 'opened_at', label: 'ses.opened_at', fmt: 'datetime' }],
      actions: [
        { key: 'move', label: 'ses.movement', perm: ['treasury.cash'], when: r => r.status === 'open', method: 'POST', path: r => `/admin/finance/sessions/${r.id}/movements`, done: 'ses.moved',
          fields: [{ name: 'kind', label: 'ses.kind', type: 'select', required: true, options: opts('ses.kind.', MOVE_KIND) }, { name: 'amount', label: 'prl.amount', type: 'number', required: true, min: 0.01 }, { name: 'counterAccountId', label: 'ses.counter', type: 'select', required: true, options: accounts, hint: 'ses.counter_hint' }, { ...reason5, minLength: 3, maxLength: 200 }] },
        { key: 'close', label: 'ses.close', perm: ['treasury.cash'], when: r => r.status === 'open', method: 'POST', path: r => `/admin/finance/sessions/${r.id}/close`, done: 'ses.closed', fields: [{ name: 'counted', label: 'ses.counted', type: 'number', required: true, min: 0, hint: 'ses.count_hint' }] },
        { key: 'review', label: 'ses.review', perm: ['treasury.review'], when: r => r.status === 'pending_review', method: 'POST', path: r => `/admin/finance/sessions/${r.id}/review`, done: 'ses.reviewed', fields: [{ name: 'note', label: 'ses.review_note', type: 'text', required: true, minLength: 5, maxLength: 300 }] },
      ],
    };
    const driverCash: ResourceConfig = {
      title: 'dc.title', intro: 'dc.intro', path: '/admin/finance/driver-cash', rowKey: 'driver_id', empty: 'dc.empty', embedded: true,
      columns: [{ key: 'full_name', label: 'f.name' }, { key: 'deliveries', label: 'dc.deliveries', fmt: 'number' }, { key: 'amount', label: 'dc.amount', fmt: 'money' }, { key: 'oldest', label: 'dc.oldest', fmt: 'datetime' }],
      actions: [{ key: 'handover', label: 'dc.receive', perm: ['treasury.handover'], method: 'POST', path: () => '/admin/finance/handovers', done: 'dc.received',
        fields: [{ name: 'registerId', label: 'dc.register', type: 'select', required: true, options: money.registers.map(r => raw(r.id, r.name)) }, { name: 'receivedAmount', label: 'dc.received_amount', type: 'number', required: true, min: 0, hint: 'dc.received_hint' }],
        body: (v, r) => ({ driverId: r.driver_id, registerId: v.registerId, receivedAmount: Number(v.receivedAmount) }) }],
    };
    const banks: ResourceConfig = {
      title: 'bank.title', intro: 'bank.intro', path: '/admin/finance/banks', rowKey: 'id', empty: 'bank.empty', embedded: true,
      columns: [{ key: 'name', label: 'f.name' }, { key: 'account_number', label: 'bank.number', ltr: true }, { key: 'balance', label: 'bank.ledger_balance', fmt: 'money' }],
      detail: row => <BankDetail bank={row} />,
      create: { label: 'bank.create', perm: ['treasury.manage'], path: '/admin/finance/banks', done: 'bank.created', fields: [{ name: 'name', label: 'f.name', type: 'text', required: true, minLength: 2, maxLength: 80 }, { name: 'accountId', label: 'reg.account', type: 'select', required: true, options: accounts, hint: 'reg.account_hint' }, { name: 'accountNumber', label: 'bank.number', type: 'text', maxLength: 60, ltr: true, hint: 'emp.encrypted_hint' }] },
    };
    const refunds: ResourceConfig = {
      title: 'rf.title', intro: 'rf.intro', path: '/admin/finance/refunds/pending', rowKey: 'id', empty: 'rf.empty', embedded: true,
      columns: [{ key: 'ticket_no', label: 'tk.no', ltr: true }, { key: 'order_no', label: 'ord.no', ltr: true }, { key: 'amount', label: 'prl.amount', fmt: 'money' }, { key: 'reason', label: 'f.reason' }],
      actions: [{ key: 'pay', label: 'rf.pay', perm: ['refunds.pay'], method: 'POST', path: r => `/admin/finance/refunds/${r.id}/pay`, done: 'rf.paid',
        fields: [{ name: 'borneBy', label: 'rf.borne_by', type: 'select', required: true, options: opts('rf.by.', BORNE_BY), hint: 'rf.borne_hint' }, { name: 'method', label: 'prl.method', type: 'select', required: true, options: opts('pm.', PAY_METHOD) }, { name: 'sourceAccountId', label: 'pm.source', type: 'select', required: true, options: money.sources, hint: 'pm.source_hint' }, { name: 'reference', label: 'prl.reference', type: 'text', maxLength: 100, ltr: true }] }],
    };
    return { registers, sessions, driverCash, banks, refunds };
  }, [accounts, money.registers, money.sources]);
  const tabs: { key: string; title: string; body: () => ReactNode }[] = [];
  if (can('treasury.read')) tabs.push({ key: 'sessions', title: t('ses.title'), body: () => <ResourcePage config={configs.sessions} /> }, { key: 'registers', title: t('reg.title'), body: () => <ResourcePage config={configs.registers} /> },
    { key: 'driver_cash', title: t('dc.title'), body: () => <ResourcePage config={configs.driverCash} /> }, { key: 'banks', title: t('bank.title'), body: () => <ResourcePage config={configs.banks} /> });
  if (can('refunds.pay')) tabs.push({ key: 'refunds', title: t('rf.title'), body: () => <ResourcePage config={configs.refunds} /> });
  return <Page title={t('trs.title')} intro={t('trs.intro')}><Tabs label={t('trs.title')} tabs={tabs} /></Page>;
}

// ---------------- settlements ----------------
const payFields = (sources: Opt[]): FieldDef[] => [{ name: 'method', label: 'prl.method', type: 'select', required: true, options: opts('pm.', PAY_METHOD) }, { name: 'sourceAccountId', label: 'pm.source', type: 'select', required: true, options: sources, hint: 'pm.source_hint' }, { name: 'reference', label: 'prl.reference', type: 'text', required: true, minLength: 3, maxLength: 100, ltr: true }];
const settleActions = (kind: 'merchants' | 'drivers', sources: Opt[]): ResourceConfig['actions'] => [
  { key: 'submit', label: 'stl.submit', perm: ['settlements.prepare'], when: r => r.status === 'draft', method: 'POST', path: r => `/admin/finance/settlements/${kind}/${r.id}/submit`, done: 'stl.submitted' },
  { key: 'cancel', label: 'stl.cancel', perm: ['settlements.prepare'], when: r => ['draft', 'pending_approval'].includes(r.status), method: 'POST', path: r => `/admin/finance/settlements/${kind}/${r.id}/cancel`, fields: [reason5], done: 'stl.cancelled', danger: true },
  { key: 'pay', label: 'stl.pay', perm: ['settlements.pay'], when: r => r.status === 'approved', method: 'POST', path: r => `/admin/finance/settlements/${kind}/${r.id}/pay`, fields: payFields(sources), done: 'stl.paid' },
];
function MerchantSettlementDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/finance/settlements/merchants/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <table className="table"><thead><tr><th>{t('ord.no')}</th><th>{t('stl.line_kind')}</th><th>{t('stl.sales')}</th><th>{t('stl.commission')}</th><th>{t('prl.amount')}</th></tr></thead>
    <tbody>{(data.lines ?? []).map((l: any, n: number) => <tr key={n}><td dir="ltr">{l.order_no ?? '—'}</td><td>{l.kind}</td><td>{fmt(l.sales, 'money')}</td><td>{fmt(l.commission, 'money')}</td><td>{fmt(l.amount, 'money')}</td></tr>)}</tbody></table>;
}
function DriverSettlementDetail({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/finance/settlements/drivers/${id}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return (data.adjustments ?? []).length === 0 ? <p className="muted small">{t('stl.no_adjustments')}</p> : <ul>{data.adjustments.map((a: any, n: number) => <li key={n}>{fmt(a.kind, enumOf('stl.dadj.', D_ADJ))} · {fmt(a.amount, 'money')} · {a.reason}{a.authorization_ref ? ` · ${a.authorization_ref}` : ''}</li>)}</ul>;
}
function MerchantPreview({ id }: { id: string }) {
  const { t } = useI18n(); const fmt = useFormat(); const { data, error } = useRecord(`/admin/finance/settlements/merchants/preview?merchantId=${id}&upTo=${today()}`);
  if (error) return <ErrorBox error={error} />; if (!data) return <Loading />;
  return <><Facts items={[['stl.sales', fmt(data.sales, 'money')], ['stl.commission', fmt(data.commission, 'money')], ['stl.refunds', fmt(data.refunds, 'money')], ['stl.adjustments', fmt(data.adjustments, 'money')], ['stl.fees', fmt(data.fees, 'money')], ['stl.net', fmt(data.net, 'money')]]} />
    {data.ordersAwaitingAccounting > 0 && <Notice kind="warn">{t('stl.awaiting_accounting', { n: data.ordersAwaitingAccounting })}</Notice>}</>;
}
export function SettlementsPage() {
  const { t } = useI18n(); const { can } = useAuth();
  const money = useMoneySources(can('settlements.pay')); const accounts = usePostable(can('settlements.prepare'));
  const [merchants, setMerchants] = useState<Opt[]>([]); const [drivers, setDrivers] = useState<Opt[]>([]);
  useEffect(() => {
    if (!can('settlements.read')) return;
    api<any[]>('GET', '/admin/finance/settlements/merchants/balances').then(r => setMerchants(r.map(m => raw(m.merchant_id, m.name)))).catch(() => setMerchants([]));
    api<any[]>('GET', '/admin/finance/settlements/drivers/parties').then(r => setDrivers(r.map(d => raw(d.id, d.name)))).catch(() => setDrivers([]));
  }, [can]);
  const configs = useMemo(() => {
    const balances: ResourceConfig = {
      title: 'stl.balances', intro: 'stl.balances_intro', path: '/admin/finance/settlements/merchants/balances', rowKey: 'merchant_id', empty: 'stl.balances_empty', embedded: true,
      columns: [{ key: 'name', label: 'f.name' }, { key: 'owed', label: 'stl.owed', fmt: 'money' }],
      detail: row => <MerchantPreview id={row.merchant_id} />,
      actions: [
        { key: 'prepare', label: 'stl.prepare', perm: ['settlements.prepare'], method: 'POST', path: () => '/admin/finance/settlements/merchants', done: 'stl.prepared', fields: [{ name: 'upTo', label: 'stl.up_to', type: 'date', required: true, initial: () => today() }], body: (v, r) => ({ partyId: r.merchant_id, upTo: v.upTo }) },
        { key: 'adjust', label: 'stl.adjust', perm: ['settlements.prepare'], method: 'POST', path: () => '/admin/finance/settlements/merchant-adjustments', done: 'stl.adjust_requested',
          fields: [{ name: 'kind', label: 'prl.kind', type: 'select', required: true, options: opts('stl.madj.', M_ADJ) }, { name: 'amount', label: 'prl.amount', type: 'number', required: true, min: 0.01 }, reason5, { name: 'counterAccountId', label: 'ses.counter', type: 'select', required: true, options: accounts }],
          body: (v, r) => ({ merchantId: r.merchant_id, kind: v.kind, amount: Number(v.amount), reason: String(v.reason ?? '').trim(), counterAccountId: v.counterAccountId }) },
      ],
    };
    const mList: ResourceConfig = {
      title: 'stl.merchants', path: '/admin/finance/settlements/merchants', rowKey: 'id', empty: 'stl.empty', embedded: true,
      filters: merchants.length ? [{ name: 'merchantId', label: 'ord.merchant', options: merchants }] : [],
      columns: [{ key: 'merchant_name', label: 'ord.merchant' }, { key: 'up_to', label: 'stl.up_to', fmt: 'date' }, { key: 'status', label: 'f.status', fmt: enumOf('stl.st.', SETTLE_ST) }, { key: 'sales', label: 'stl.sales', fmt: 'money' }, { key: 'commission', label: 'stl.commission', fmt: 'money' }, { key: 'refunds', label: 'stl.refunds', fmt: 'money' }, { key: 'net', label: 'stl.net', fmt: 'money' }, { key: 'paid_at', label: 'stl.paid_at', fmt: 'date' }],
      detail: row => <MerchantSettlementDetail id={row.id} />, actions: settleActions('merchants', money.sources),
    };
    const dList: ResourceConfig = {
      title: 'stl.drivers', path: '/admin/finance/settlements/drivers', rowKey: 'id', empty: 'stl.empty', embedded: true,
      filters: drivers.length ? [{ name: 'driverId', label: 'dsp.driver', options: drivers }] : [],
      columns: [{ key: 'driver_name', label: 'dsp.driver' }, { key: 'up_to', label: 'stl.up_to', fmt: 'date' }, { key: 'status', label: 'f.status', fmt: enumOf('stl.st.', SETTLE_ST) }, { key: 'deliveries', label: 'dc.deliveries', fmt: 'number' }, { key: 'fees', label: 'stl.delivery_fees', fmt: 'money' }, { key: 'bonuses', label: 'stl.bonuses', fmt: 'money' }, { key: 'deductions', label: 'stl.deductions', fmt: 'money' }, { key: 'net', label: 'stl.net', fmt: 'money' }],
      detail: row => <DriverSettlementDetail id={row.id} />, actions: settleActions('drivers', money.sources),
      create: { label: 'stl.prepare_driver', perm: ['settlements.prepare'], path: '/admin/finance/settlements/drivers', done: 'stl.prepared', fields: [{ name: 'partyId', label: 'dsp.driver', type: 'select', required: true, options: drivers }, { name: 'upTo', label: 'stl.up_to', type: 'date', required: true }] },
    };
    return { balances, mList, dList };
  }, [accounts, merchants, drivers, money.sources]);
  const tabs: { key: string; title: string; body: () => ReactNode }[] = [
    { key: 'balances', title: t('stl.balances'), body: () => <ResourcePage config={configs.balances} /> },
    { key: 'merchants', title: t('stl.merchants'), body: () => <ResourcePage config={configs.mList} /> },
    { key: 'drivers', title: t('stl.drivers'), body: () => <><DriverAdjustment drivers={drivers} /><ResourcePage config={configs.dList} /></> },
  ];
  return <Page title={t('stl.title')} intro={t('stl.intro')}>{can('settlements.read') ? <Tabs label={t('stl.title')} tabs={tabs} /> : null}</Page>;
}
function DriverAdjustment({ drivers }: { drivers: Opt[] }) {
  const { t } = useI18n(); const { can } = useAuth();
  const [v, setV] = useState<Record<string, string>>({ kind: 'bonus' }); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  if (!can('settlements.prepare')) return null;
  const set = (k: string) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', '/admin/finance/settlements/driver-adjustments', { driverId: v.driverId, kind: v.kind, amount: Number(v.amount), reason: (v.reason ?? '').trim(), ...(v.authorizationRef?.trim() ? { authorizationRef: v.authorizationRef.trim() } : {}) }); setV({ kind: 'bonus' }); setOk(true); } catch (x) { setErr(x); } };
  return (
    <details className="card"><summary><strong>{t('stl.dadjust')}</strong></summary>
      <form className="grid-form" onSubmit={send} aria-label={t('stl.dadjust')}>
        <ErrorBox error={err} />{ok && <Notice kind="ok">{t('stl.adjust_requested')}</Notice>}
        <Field label={t('dsp.driver')}><select value={v.driverId ?? ''} onChange={set('driverId')} required><option value="">—</option>{drivers.map(d => <option key={d.value} value={d.value}>{d.l}</option>)}</select></Field>
        <Field label={t('prl.kind')}><select value={v.kind} onChange={set('kind')}>{opts('stl.dadj.', D_ADJ).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select></Field>
        <Field label={t('prl.amount')}><input type="number" step="0.01" min={0.01} value={v.amount ?? ''} onChange={set('amount')} required /></Field>
        <Field label={t('f.reason')}><input value={v.reason ?? ''} onChange={set('reason')} required minLength={5} maxLength={300} /></Field>
        <Field label={t('stl.basis')} hint={t('stl.basis_hint')}><input value={v.authorizationRef ?? ''} onChange={set('authorizationRef')} required={v.kind === 'deduction'} maxLength={200} /></Field>
        <button className="btn btn-primary">{t('stl.adjust_send')}</button>
      </form>
    </details>
  );
}
