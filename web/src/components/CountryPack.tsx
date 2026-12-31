import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice } from './ui';

interface Item { key: string; kind: 'setting' | 'holidays' | 'payroll_draft' | 'info'; setting?: string; value?: unknown; current?: unknown; sources: { title: string; url: string }[]; caution: string | null; facts?: Record<string, any> }
interface Pack { country: string; checkedOn: string; reviewed: boolean; items: Item[] }
const show = (v: unknown) => (v === undefined || v === null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/**
 * Proposed values for Algeria, each with its sources. Nothing changes until a person ticks items and gives a reason; each item is then
 * applied by the server with its own permission (settings, holidays, payroll rules) and the result of each is shown.
 */
export function CountryPack({ onApplied }: { onApplied: () => Promise<void> }) {
  const { t, has } = useI18n();
  const [pack, setPack] = useState<Pack | null>(null); const [err, setErr] = useState<unknown>(null); const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string[]>([]); const [year, setYear] = useState(''); const [why, setWhy] = useState(''); const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ key: string; ok: boolean; code?: string; detail?: any }[] | null>(null);
  useEffect(() => { if (open && !pack) api<Pack>('GET', '/settings/country-pack/dz').then(p => { setPack(p); setYear(String(Number(p.checkedOn.slice(0, 4)) + 1)); }).catch(setErr); }, [open, pack]);
  const title = (k: string) => t(`pack.item.${k}`);
  const apply = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try { const r = await api<any>('POST', '/settings/country-pack/dz/apply', { items: sel, year: Number(year), reason: why.trim() }); setResults(r.results); setSel([]); setWhy(''); setPack(null); await onApplied(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return <details className="card" open={open} onToggle={e => setOpen((e.target as HTMLDetailsElement).open)} data-pack="dz">
    <summary><strong>{t('pack.title')}</strong></summary>
    <Notice kind="warn">{t('pack.warning')}</Notice>
    <ErrorBox error={err} />
    {results && <ul className="list" aria-label={t('pack.results')} data-results>{results.map(r => <li key={r.key} data-result={r.key}>
      <strong>{title(r.key)}</strong>: {r.ok ? <span className="badge">{t('pack.done')}</span> : <span className="badge badge-warn">{has(`pack.err.${r.code}`) ? t(`pack.err.${r.code}`) : t('pack.err.failed')}</span>}
      {r.detail?.added && <span className="small muted"> · {t('pack.holidays_added', { n: r.detail.added.length, kept: r.detail.kept.length })}</span>}
      {r.detail?.status === 'draft' && <span className="small muted"> · {t('pack.draft_made')}</span>}</li>)}</ul>}
    {open && !pack && !err && <Loading />}
    {pack && <form onSubmit={apply} aria-label={t('pack.title')}>
      <p className="small muted">{t('pack.checked_on', { date: pack.checkedOn })}</p>
      <ul className="list">{pack.items.map(i => <li key={i.key} className="card" data-item={i.key}>
        <label className="check">{i.kind !== 'info' && <input type="checkbox" checked={sel.includes(i.key)} onChange={e => setSel(o => (e.target.checked ? [...o, i.key] : o.filter(x => x !== i.key)))} />} <strong>{title(i.key)}</strong>{i.kind === 'info' && <span className="badge badge-muted">{t('pack.info_only')}</span>}</label>
        {i.kind === 'setting' && <p className="small"><code dir="ltr">{i.setting}</code>: {t('pack.now')} <strong dir="ltr">{show(i.current)}</strong> → {t('pack.proposed')} <strong dir="ltr">{show(i.value)}</strong></p>}
        {i.facts?.holidays && <ul className="small">{i.facts.holidays.map((h: any) => <li key={h.name}>{h.md ? <span dir="ltr">{h.md} · </span> : null}{h.name}{h.days ? ` · ${t('pack.days', { n: h.days })}` : ''}</li>)}</ul>}
        {i.facts?.monthly_dzd && <p className="small">{t('pack.snmg', { amount: i.facts.monthly_dzd.toLocaleString('fr-DZ'), since: i.facts.since })}</p>}
        <p className="small muted">{has(`pack.caution.${i.key}`) ? t(`pack.caution.${i.key}`) : i.caution}</p>
        <p className="small">{t('pack.sources')}: {i.sources.map((s, n) => <span key={s.url}>{n > 0 && ' · '}<a href={s.url} target="_blank" rel="noopener noreferrer" dir="auto">{s.title}</a></span>)}</p>
      </li>)}</ul>
      <Field label={t('pack.year')} hint={t('pack.year_hint')}><input type="number" min={2020} max={2100} value={year} onChange={e => setYear(e.target.value)} required dir="ltr" /></Field>
      <Field label={t('set.reason')} hint={t('set.reason_hint')}><input value={why} onChange={e => setWhy(e.target.value)} required minLength={5} maxLength={300} /></Field>
      <button className="btn btn-primary" disabled={busy || sel.length === 0}>{t('pack.apply', { n: sel.length })}</button>
    </form>}
  </details>;
}
