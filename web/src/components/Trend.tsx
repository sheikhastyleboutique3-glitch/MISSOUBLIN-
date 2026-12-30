import { useEffect, useMemo, useState } from 'react';
import { api, apiBlob } from '../api';
import { LOCALE, useI18n } from '../i18n';
import { ErrorBox, Field, formatValue, Loading, Notice } from './ui';

export interface TrendData { period: { from: string; to: string; timezone: string }; days: string[]; series: Record<string, (number | string)[]> }
const UNIT: Record<string, string> = { gmv_completed: 'DZD' };

/** Saves a protected download (CSV) under a file name. The access token is sent; the address cannot be shared. */
export async function download(path: string, filename: string) {
  const blob = await apiBlob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Highest value and its day, and the total. Pure, so the summary read out to screen readers is tested. */
export function summarize(days: string[], values: (number | string)[]) {
  let max = 0, at: string | null = null, total = 0;
  values.forEach((v, i) => { const n = Number(v); total += n; if (n > max) { max = n; at = days[i]; } });
  return { max, at, total: Math.round(total * 100) / 100 };
}

/**
 * Daily bars for one figure, drawn from the server's values only (no smoothing, no forecast). A table with every value sits under the
 * chart for screen readers and for reading exact numbers.
 */
export function TrendChart({ query }: { query: string }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState<TrendData | null>(null); const [err, setErr] = useState<unknown>(null); const [key, setKey] = useState('');
  useEffect(() => { setData(null); setErr(null); api<TrendData>('GET', `/admin/bi/trend${query}`).then(d => { setData(d); setKey(k => (k && d.series[k] ? k : Object.keys(d.series)[0] ?? '')); }).catch(setErr); }, [query]);
  const values = useMemo(() => (data && key ? data.series[key] ?? [] : []), [data, key]);
  if (err) return <ErrorBox error={err} />;
  if (!data) return <Loading />;
  const keys = Object.keys(data.series);
  if (!keys.length) return null;
  const unit = UNIT[key] ?? 'count'; const fmt = (v: number | string) => formatValue(v, unit, LOCALE[lang], t);
  const s = summarize(data.days, values);
  const W = 720, H = 180, pad = 4, n = data.days.length, bw = (W - pad * 2) / Math.max(n, 1);
  const label = t('dash.trend_summary', { total: fmt(s.total), max: fmt(s.max), day: s.at ?? '—' });
  return <section className="card" aria-labelledby="trend-h">
    <div className="approval-head"><h2 id="trend-h">{t('dash.trend')}</h2>
      <Field label={t('dash.trend_series')}><select value={key} onChange={e => setKey(e.target.value)}>{keys.map(k => <option key={k} value={k}>{t(`bi.m.${k}`)}</option>)}</select></Field></div>
    {s.total === 0 ? <Notice>{t('dash.trend_empty')}</Notice> : <figure className="trend">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${t(`bi.m.${key}`)}: ${label}`} preserveAspectRatio="none" className="trend-svg">
        {values.map((v, i) => { const h = s.max > 0 ? (Number(v) / s.max) * (H - pad * 2) : 0; return <rect key={i} data-day={data.days[i]} x={pad + i * bw + bw * 0.1} y={H - pad - h} width={Math.max(bw * 0.8, 0.5)} height={h} className="trend-bar"><title>{`${data.days[i]}: ${fmt(v)}`}</title></rect>; })}
      </svg>
      <figcaption className="small muted"><span dir="ltr">{data.days[0]}</span> → <span dir="ltr">{data.days[n - 1]}</span> · {label}</figcaption>
    </figure>}
    <details><summary>{t('dash.trend_table')}</summary>
      <table className="table"><thead><tr><th>{t('dash.date')}</th><th>{t(`bi.m.${key}`)}</th></tr></thead>
        <tbody>{data.days.map((d, i) => <tr key={d}><td dir="ltr">{d}</td><td>{fmt(values[i])}</td></tr>)}</tbody></table></details>
  </section>;
}
