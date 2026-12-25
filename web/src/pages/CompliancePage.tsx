import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { Tabs } from '../components/Tabs';

interface Ob { id: string; ref_no: string; title: string; authority: string | null; category: string; frequency: string; owner_name: string | null; next_due_on: string | null; status: string; verified: boolean; origin: string; source_ref: string | null; suggested_ref: string | null; days_left: number | null; overdue: boolean; created_by: string; last_edited_by: string | null }
interface Example { key: string; category: string; authority: string; suggestedFrequency: string; suggestedRef: string | null; title: string; description: string; imported: boolean }

/** The company's legal duties. Nothing counts until a legal reviewer, who did not write it, confirms it against an official text. */
export function CompliancePage() {
  const { t } = useI18n(); const { can } = useAuth();
  const [version, setVersion] = useState(0);
  const tabs = [{ key: 'list', title: t('cmp.tab.list'), body: () => <Obligations version={version} /> }];
  if (can('compliance.manage')) tabs.push({ key: 'examples', title: t('cmp.tab.examples'), body: () => <Examples onImported={() => setVersion(v => v + 1)} /> });
  return <Page title={t('cmp.title')} intro={t('cmp.intro')}><Notice kind="warn">{t('cmp.disclaimer')}</Notice><Tabs label={t('cmp.title')} tabs={tabs} /></Page>;
}

function Obligations({ version }: { version: number }) {
  const { t, has } = useI18n(); const { can, profile } = useAuth();
  const [rows, setRows] = useState<Ob[] | null>(null); const [sum, setSum] = useState<any>(null); const [error, setError] = useState<unknown>(null);
  const [open, setOpen] = useState<{ id: string; mode: 'verify' | 'file' | 'retire' } | null>(null);
  const load = useCallback(async () => { try { const [r, s] = await Promise.all([api<Ob[]>('GET', '/admin/compliance'), api('GET', '/admin/compliance/summary')]); setRows(r); setSum(s); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load, version]);
  const label = (prefix: string, v: string) => (has(`${prefix}.${v}`) ? t(`${prefix}.${v}`) : v);
  return (
    <div className="stack">
      <ErrorBox error={error} />
      {sum && <div className="metrics">
        {(['active', 'overdue', 'due_soon', 'unverified_drafts'] as const).map(k => <article key={k} className="metric" data-key={k}><div className="metric-label">{t(`cmp.sum.${k}`)}</div><div className="metric-value">{sum[k]}</div></article>)}
      </div>}
      {!rows && !error && <Loading />}
      {rows && rows.length === 0 && <Notice>{t('cmp.empty')}</Notice>}
      {rows && rows.length > 0 && (
        <ul className="list">{rows.map(o => {
          const author = o.created_by === profile?.id || o.last_edited_by === profile?.id;
          return (
            <li key={o.id} className="card" data-id={o.id}>
              <div className="approval-head">
                <strong dir="auto">{o.title}</strong>
                <span className={o.status === 'active' ? 'badge' : o.status === 'draft' ? 'badge badge-warn' : 'badge badge-muted'}>{label('cmp.status', o.status)}</span>
                {o.overdue && <span className="badge badge-danger">{t('cmp.overdue')}</span>}
                {o.origin === 'example' && <span className="badge badge-muted">{t('cmp.from_example')}</span>}
              </div>
              <p className="muted small">{o.ref_no} · {label('cmp.cat', o.category)} · {label('cmp.freq', o.frequency)}{o.authority ? ` · ${o.authority}` : ''}{o.owner_name ? ` · ${t('cmp.owner', { name: o.owner_name })}` : ''}</p>
              {o.next_due_on && <p className="small">{t('cmp.due', { date: o.next_due_on })}</p>}
              {o.status === 'active' && o.source_ref && <p className="small">{t('cmp.source')}: <span dir="auto">{o.source_ref}</span></p>}
              {o.status === 'draft' && <p className="small muted">{t('cmp.not_counted')}{o.suggested_ref ? ` ${t('cmp.suggested', { ref: o.suggested_ref })}` : ''}</p>}
              <div className="row">
                {o.status === 'draft' && can('compliance.verify') && (author ? <span className="small muted">{t('cmp.cannot_verify_own')}</span> : <button className="btn btn-small btn-primary" onClick={() => setOpen({ id: o.id, mode: 'verify' })}>{t('cmp.verify')}</button>)}
                {o.status === 'active' && can('compliance.manage') && <button className="btn btn-small" onClick={() => setOpen({ id: o.id, mode: 'file' })}>{t('cmp.record_filing')}</button>}
                {o.status !== 'retired' && can('compliance.manage') && <button className="btn btn-small btn-ghost" onClick={() => setOpen({ id: o.id, mode: 'retire' })}>{t('cmp.retire')}</button>}
              </div>
              {open?.id === o.id && <ActionForm ob={o} mode={open.mode} onDone={async () => { setOpen(null); await load(); }} onCancel={() => setOpen(null)} />}
            </li>
          );
        })}</ul>
      )}
    </div>
  );
}

function ActionForm({ ob, mode, onDone, onCancel }: { ob: Ob; mode: 'verify' | 'file' | 'retire'; onDone: () => Promise<void>; onCancel: () => void }) {
  const { t } = useI18n();
  const [a, setA] = useState(mode === 'verify' ? ob.source_ref ?? '' : ''); const [b, setB] = useState(''); const [c, setC] = useState(new Date().toISOString().slice(0, 10)); const [d, setD] = useState('');
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    try {
      if (mode === 'verify') await api('POST', `/admin/compliance/${ob.id}/verify`, { sourceRef: a.trim() || undefined, note: b });
      if (mode === 'file') await api('POST', `/admin/compliance/${ob.id}/complete`, { filedOn: c, reference: a, note: b || undefined, nextDueOn: d || undefined });
      if (mode === 'retire') await api('POST', `/admin/compliance/${ob.id}/retire`, { reason: b });
      await onDone();
    } catch (x) { setError(x); }
  };
  return (
    <form className="subform" onSubmit={submit} aria-label={t(`cmp.form.${mode}`)}>
      <h3>{t(`cmp.form.${mode}`)}</h3>
      <ErrorBox error={error} />
      {mode === 'verify' && <>
        <Field label={t('cmp.f.source')} hint={t('cmp.f.source_hint')}><input value={a} onChange={e => setA(e.target.value)} required minLength={3} maxLength={500} /></Field>
        <Field label={t('cmp.f.note')} hint={t('cmp.f.note_hint')}><textarea value={b} onChange={e => setB(e.target.value)} required minLength={5} maxLength={1000} rows={3} /></Field>
      </>}
      {mode === 'file' && <>
        <Field label={t('cmp.f.filed_on')}><input type="date" value={c} onChange={e => setC(e.target.value)} required /></Field>
        <Field label={t('cmp.f.reference')} hint={t('cmp.f.reference_hint')}><input value={a} onChange={e => setA(e.target.value)} required minLength={2} maxLength={200} /></Field>
        <Field label={t('cmp.f.note_optional')}><input value={b} onChange={e => setB(e.target.value)} maxLength={500} /></Field>
        <Field label={t('cmp.f.next_due')} hint={t('cmp.f.next_due_hint')}><input type="date" value={d} onChange={e => setD(e.target.value)} /></Field>
      </>}
      {mode === 'retire' && <Field label={t('cmp.f.reason')}><input value={b} onChange={e => setB(e.target.value)} required minLength={5} maxLength={500} /></Field>}
      <div className="row"><button className="btn btn-primary">{t('common.save')}</button><button type="button" className="btn btn-ghost" onClick={onCancel}>{t('common.cancel')}</button></div>
    </form>
  );
}

function Examples({ onImported }: { onImported: () => void }) {
  const { t, has } = useI18n();
  const [rows, setRows] = useState<Example[] | null>(null); const [error, setError] = useState<unknown>(null);
  const [pick, setPick] = useState<Set<string>>(new Set()); const [done, setDone] = useState<number | null>(null);
  const load = useCallback(async () => { try { setRows(await api('GET', '/admin/compliance/examples')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const toggle = (k: string) => setPick(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const doImport = async () => { setError(null); setDone(null); try { const r = await api<{ imported: unknown[] }>('POST', '/admin/compliance/examples/import', { keys: [...pick] }); setDone(r.imported.length); setPick(new Set()); await load(); onImported(); } catch (e) { setError(e); } };
  return (
    <div className="stack">
      <Notice kind="warn">{t('cmp.ex.note')}</Notice>
      <ErrorBox error={error} />
      {done !== null && <Notice kind="ok">{t('cmp.ex.done', { n: done })}</Notice>}
      {!rows && !error && <Loading />}
      {rows && <ul className="list">{rows.map(x => (
        <li key={x.key} className="card" data-key={x.key}>
          <label className="check">
            <input type="checkbox" disabled={x.imported} checked={x.imported || pick.has(x.key)} onChange={() => toggle(x.key)} />
            <strong dir="auto">{x.title}</strong>{x.imported && <span className="badge badge-muted">{t('cmp.ex.imported')}</span>}
          </label>
          <p className="small" dir="auto">{x.description}</p>
          <p className="muted small">{has(`cmp.cat.${x.category}`) ? t(`cmp.cat.${x.category}`) : x.category} · {x.authority}{x.suggestedRef ? ` · ${t('cmp.suggested', { ref: x.suggestedRef })}` : ''}</p>
        </li>))}</ul>}
      {rows && <div><button className="btn btn-primary" disabled={pick.size === 0} onClick={doImport}>{t('cmp.ex.import', { n: pick.size })}</button></div>}
    </div>
  );
}
