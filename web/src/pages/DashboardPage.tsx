import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { LOCALE, useI18n } from '../i18n';
import { ErrorBox, Field, formatValue, Loading, Notice, Page } from '../components/ui';
import { InsightsPanel } from '../components/InsightsPanel';
import { download, TrendChart } from '../components/Trend';

interface Metric { key: string; label: string; value: number | string | null; unit: string; definition: string; previous?: number | string | null; change?: { kind: 'percent' | 'points'; value: number } | null }
interface Section { key: string; title: string; metrics: Metric[]; lists?: Record<string, any[]> }
interface Dashboard { period: { from: string; to: string; timezone: string; previous?: { from: string; to: string } }; generatedAt: string; sections: Section[] }

/** Every figure comes from the server as computed at that moment. The UI only formats it; it never estimates or fills a gap. */
export function DashboardPage() {
  const { t, has, lang } = useI18n();
  const [data, setData] = useState<Dashboard | null>(null); const [error, setError] = useState<unknown>(null);
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [query, setQuery] = useState(''); const [dlErr, setDlErr] = useState<unknown>(null);
  const load = useCallback(async (f?: string, tt?: string) => {
    setError(null);
    const q = new URLSearchParams(); if (f) q.set('from', f); if (tt) q.set('to', tt); const qs = q.toString() ? `?${q}` : ''; setQuery(qs);
    try { setData(await api<Dashboard>('GET', `/admin/bi/dashboard${qs}`)); } catch (e) { setError(e); }
  }, []);
  const save = async (path: string, name: string) => { setDlErr(null); try { await download(`${path}${query}`, name); } catch (e) { setDlErr(e); } };
  useEffect(() => { load(); }, [load]);
  const submit = (e: FormEvent) => { e.preventDefault(); load(from, to); };
  const label = (m: Metric) => (has(`bi.m.${m.key}`) ? t(`bi.m.${m.key}`) : m.label);
  const title = (s: Section) => (has(`bi.s.${s.key}`) ? t(`bi.s.${s.key}`) : s.title);

  return (
    <Page title={t('dash.title')} intro={t('dash.intro')}
      actions={<form className="period" onSubmit={submit}>
        <Field label={t('dash.from')}><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
        <Field label={t('dash.to')}><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
        <button className="btn">{t('dash.apply')}</button>
      </form>}>
      <InsightsPanel scope="company" />
      <ErrorBox error={error} />
      {!data && !error && <Loading />}
      {data && <>
        <p className="muted small">{t('dash.period', { from: data.period.from, to: data.period.to, tz: data.period.timezone })} · {t('dash.generated', { at: new Date(data.generatedAt).toLocaleString(LOCALE[lang]) })}</p>
        {data.period.previous && <p className="muted small" data-previous>{t('dash.compared_with', { from: data.period.previous.from, to: data.period.previous.to })}</p>}
        <div className="row" role="group" aria-label={t('dash.downloads')}>
          <button className="btn btn-small btn-ghost" onClick={() => save('/admin/bi/dashboard.csv', `dashboard-${data.period.from}-${data.period.to}.csv`)}>{t('dash.download_csv')}</button>
          <button className="btn btn-small btn-ghost" onClick={() => save('/admin/bi/trend.csv', `daily-${data.period.from}-${data.period.to}.csv`)}>{t('dash.download_daily')}</button>
        </div><ErrorBox error={dlErr} />
        <Notice>{t('dash.null_note')}</Notice>
        <TrendChart query={query} />
        {data.sections.length === 0 && <Notice kind="warn">{t('dash.no_sections')}</Notice>}
        {data.sections.map(s => (
          <section key={s.key} className="card" aria-labelledby={`s-${s.key}`}>
            <h2 id={`s-${s.key}`}>{title(s)}</h2>
            <div className="metrics">
              {s.metrics.map(m => (
                <article key={m.key} className={`metric${m.value === null ? ' metric-null' : ''}`} data-key={m.key}>
                  <div className="metric-label">{label(m)}</div>
                  <div className="metric-value">{formatValue(m.value, m.unit, LOCALE[lang], t)}</div>
                  {'previous' in m && <Compare m={m} />}
                  <details><summary>{t('dash.definition')}</summary>{has(`bi.d.${m.key}`) ? <p dir="auto">{t(`bi.d.${m.key}`)}</p> : <p dir="ltr" lang="en">{m.definition}</p>}</details>
                </article>
              ))}
            </div>
            {s.lists?.top_merchants && s.lists.top_merchants.length > 0 && (
              <table className="table"><caption>{t('dash.top_merchants')}</caption>
                <thead><tr><th>{t('dash.merchant')}</th><th>{t('dash.orders')}</th><th>{t('dash.value')}</th></tr></thead>
                <tbody>{s.lists.top_merchants.map((r: any) => <tr key={r.id}><td>{r.name}</td><td>{r.orders}</td><td>{formatValue(r.gmv, 'DZD', LOCALE[lang], t)}</td></tr>)}</tbody>
              </table>
            )}
            {s.lists?.by_wilaya && s.lists.by_wilaya.length > 0 && (
              <table className="table" data-list="by_wilaya"><caption>{t('dash.by_wilaya')}</caption>
                <thead><tr><th>{t('dash.wilaya')}</th><th>{t('dash.orders')}</th><th>{t('dash.completed')}</th><th>{t('dash.value')}</th></tr></thead>
                <tbody>{s.lists.by_wilaya.map((r: any) => <tr key={r.wilaya}><td dir="auto">{r.wilaya === '?' ? t('dash.wilaya_unknown') : r.wilaya}</td><td>{r.orders}</td><td>{r.completed}</td><td>{formatValue(r.gmv, 'DZD', LOCALE[lang], t)}</td></tr>)}</tbody>
              </table>
            )}
          </section>
        ))}
      </>}
    </Page>
  );
}

/** The same figure over the period just before, and the change as the server computed it. No colour for good or bad: a rise in
 *  cancellations is not good news, so the arrow only says the direction. */
function Compare({ m }: { m: Metric }) {
  const { t, lang } = useI18n();
  const before = formatValue(m.previous ?? null, m.unit, LOCALE[lang], t);
  const c = m.change; const n = c ? new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(c.value) : '';
  return <div className="metric-compare small muted" data-compare>
    {c ? <span data-change={c.kind}>{c.value > 0 ? '▲' : c.value < 0 ? '▼' : '='} {t(c.kind === 'points' ? 'dash.change_pts' : 'dash.change_pct', { v: n })}</span> : <span data-change="none">{t('dash.change_none')}</span>}
    {' · '}{t('dash.before', { v: before })}
  </div>;
}
