import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBox } from './ui';

interface Card { code: string; kind: 'alert' | 'suggestion' | 'report' | 'note'; category: string; tone: 'high' | 'medium' | 'info' | 'good'; text: string; action?: string }
interface Insights { scope: 'company' | 'merchant'; generatedAt: string; score: number | null; band: 'excellent' | 'good' | 'watch' | 'risky' | null; factors: { key: string; value: number; weight: number }[]; cards: Card[] }
interface Answer { answer: string; generatedBy: string; aiStatus: 'off' | 'not_configured' | 'used' | 'fallback'; note: string }

/** Where a card's "Open" link goes. Only screens that exist for that kind of reader; a card without a place to go simply has no link. */
const ROUTES: Record<'company' | 'merchant', Record<string, string>> = {
  company: { orders: '/orders', dispatch: '/dispatch', drivers: '/drivers', merchants: '/merchants', support: '/support', accounting: '/accounting', scheduler: '/scheduler', approvals: '/approvals', inventory: '/inventory' },
  merchant: { orders: '/', products: '/products' },
};
const ICON: Record<Card['kind'], string> = { alert: '⚠', suggestion: '✦', report: '✓', note: 'ℹ' };

/**
 * The smart assistant. Everything on it comes from the server (analysis of the shop's or the company's own data); this component only shows it.
 * The score and each card say what they are based on, an estimate is always called an estimate, and the answer to a question says whether a language model or fixed rules wrote it.
 */
export function InsightsPanel({ scope, compact = false }: { scope: 'company' | 'merchant'; compact?: boolean }) {
  const { t, has } = useI18n();
  const base = scope === 'company' ? '/admin/insights' : '/merchant/insights';
  const [data, setData] = useState<Insights | null>(null); const [error, setError] = useState<unknown>(null);
  const [open, setOpen] = useState(!compact);
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(false); const [ans, setAns] = useState<Answer | null>(null); const [askErr, setAskErr] = useState<unknown>(null);
  const load = useCallback(async () => { try { setData(await api<Insights>('GET', base)); setError(null); } catch (e) { setError(e); } }, [base]);
  useEffect(() => { load(); }, [load]);
  const ask = async (e: FormEvent) => {
    e.preventDefault(); if (q.trim().length < 3) return;
    setBusy(true); setAskErr(null); setAns(null);
    try { setAns(await api<Answer>('POST', `${base}/ask`, { question: q.trim() })); } catch (x) { setAskErr(x); } finally { setBusy(false); }
  };
  const label = (prefix: string, key: string) => (has(`${prefix}.${key}`) ? t(`${prefix}.${key}`) : key);
  const shown = data ? (open ? data.cards : data.cards.slice(0, 2)) : [];

  return <section className="ai" aria-labelledby="ai-title" data-ai={scope}>
    <header className="ai-head">
      <div><h2 id="ai-title">{t('ai.title')}</h2><p className="ai-live"><span className="ai-dot" aria-hidden="true" /> {t('ai.live')}</p></div>
      <div className="ai-score" aria-label={t('ai.score')}>
        <strong>{data?.score ?? '—'}</strong><small>{t('ai.score')}</small>
      </div>
    </header>
    {error !== null && !data && <p className="ai-empty" role="status">{t('ai.unavailable')}</p>}   {/* a quiet line: the rest of the page is correct */}
    {data && <>
      <div className="ai-meter" role="img" aria-label={data.score === null ? t('ai.score_none') : `${t('ai.score')}: ${data.score}`}>
        <span className="ai-bar"><span style={{ width: `${data.score ?? 0}%` }} data-band={data.band ?? 'none'} /></span>
        <span className="ai-band">{data.band ? t(`ai.band.${data.band}`) : t('ai.score_none')}</span>
      </div>
      {data.cards.length === 0 ? <p className="ai-empty">{t('ai.empty')}</p> :
        <ul className="ai-cards">{shown.map(c => <li key={c.code} className="ai-card" data-tone={c.tone} data-code={c.code}>
          <span className="ai-ico" aria-hidden="true">{ICON[c.kind]}</span>
          <div><p className="ai-card-head"><strong>{label('ai.kind', c.kind)}</strong> <span className="ai-tag">{label('ai.cat', c.category)}</span></p>
            <p>{c.text}</p>
            {c.action && ROUTES[scope][c.action] && <Link className="ai-go" to={ROUTES[scope][c.action]}>{t('ai.go')} →</Link>}</div>
        </li>)}</ul>}
      {compact && data.cards.length > 2 && <button type="button" className="ai-more" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? t('ai.less') : t('ai.more', { n: data.cards.length - 2 })}</button>}
      {(!compact || open) && <>
        <form className="ai-ask" onSubmit={ask} aria-label={t('ai.ask_label')}>
          <label htmlFor="ai-q">{t('ai.ask_label')}</label>
          <div className="ai-row"><input id="ai-q" value={q} onChange={e => setQ(e.target.value)} maxLength={300} minLength={3} placeholder={t('ai.ask_ph')} />
            <button className="btn btn-primary" disabled={busy || q.trim().length < 3}>{busy ? t('ai.asking') : t('ai.ask_btn')}</button></div>
        </form>
        <ErrorBox error={askErr} />
        {ans && <div className="ai-answer" role="status" data-by={ans.generatedBy} data-status={ans.aiStatus}>
          <p className="ai-badge">{ans.generatedBy === 'rules' ? t('ai.by_rules') : t('ai.by_model')}</p>
          <p className="ai-text">{ans.answer}</p>
          {ans.aiStatus === 'fallback' && <p className="small">{t('ai.fallback')}</p>}
          {ans.aiStatus === 'not_configured' && <p className="small">{t('ai.not_configured')}</p>}
          <p className="small">{ans.note}</p>
        </div>}
        {data.factors.length > 0 && <details className="ai-how"><summary>{t('ai.how')}</summary>
          <ul>{data.factors.map(f => <li key={f.key}>{label('ai.factor', f.key)}: <strong>{f.value}</strong> <span className="small">({t('ai.weight', { w: f.weight })})</span></li>)}</ul>
          <p className="small">{t('ai.how_note')}</p></details>}
        <p className="ai-foot small">{t('ai.disclaimer')} <button type="button" className="ai-link" onClick={load}>{t('ai.refresh')}</button></p>
      </>}
    </>}
  </section>;
}
