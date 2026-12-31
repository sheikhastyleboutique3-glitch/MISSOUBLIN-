import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { CountryPack } from '../components/CountryPack';

type Value = unknown;
const show = (v: Value) => (typeof v === 'boolean' ? (v ? '✔' : '✘') : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Each value is checked by the server's validator; the UI only offers an input of the right kind and asks for the reason the change is audited with. */
export function SettingsPage() {
  const { t, has } = useI18n();
  const { can } = useAuth();
  const [all, setAll] = useState<Record<string, Value> | null>(null); const [error, setError] = useState<unknown>(null);
  const [edit, setEdit] = useState<string | null>(null); const [draft, setDraft] = useState(''); const [reason, setReason] = useState('');
  const [saveError, setSaveError] = useState<unknown>(null); const [localError, setLocalError] = useState<string | null>(null); const [saved, setSaved] = useState<string | null>(null);
  const load = useCallback(async () => { try { setAll(await api('GET', '/settings')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const manage = can('settings.manage');
  const label = (k: string) => (has(`set.${k}`) ? t(`set.${k}`) : k);

  const start = (k: string) => { setEdit(k); setReason(''); setSaveError(null); setLocalError(null); setSaved(null); const v = all![k]; setDraft(typeof v === 'object' ? JSON.stringify(v) : String(v)); };
  const parse = (k: string): Value => {
    const cur = all![k];
    if (typeof cur === 'boolean') return draft === 'true';
    if (typeof cur === 'number') return draft.trim() === '' ? NaN : Number(draft);
    if (typeof cur === 'object') return JSON.parse(draft);
    return draft;
  };
  const save = async (e: FormEvent) => {
    e.preventDefault(); setSaveError(null); setLocalError(null);
    let value: Value; try { value = parse(edit!); } catch { setLocalError(t('set.bad_json')); return; }
    try { await api('PATCH', `/settings/${encodeURIComponent(edit!)}`, { value, reason }); setSaved(edit); setEdit(null); await load(); } catch (err) { setSaveError(err); }
  };

  return (
    <Page title={t('set.title')} intro={t('set.intro')}>
      <ErrorBox error={error} />
      {!manage && all && <Notice>{t('set.read_only')}</Notice>}
      {saved && <Notice kind="ok">{t('set.saved', { key: label(saved) })}</Notice>}
      {!all && !error && <Loading />}
      {all && <CountryPack onApplied={load} />}
      {all && (
        <table className="table settings">
          <thead><tr><th>{t('set.setting')}</th><th>{t('set.value')}</th>{manage && <th />}</tr></thead>
          <tbody>
            {Object.keys(all).sort().map(k => (
              <tr key={k} data-key={k}>
                <td><div>{label(k)}</div><code className="muted small" dir="ltr">{k}</code></td>
                <td dir="ltr">{show(all[k])}</td>
                {manage && <td>{edit === k ? null : <button className="btn btn-small" onClick={() => start(k)}>{t('common.edit')}</button>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {edit && all && (
        <form className="card edit" onSubmit={save} aria-label={t('set.edit_title', { key: label(edit) })}>
          <h2>{t('set.edit_title', { key: label(edit) })}</h2>
          <ErrorBox error={saveError} />
          {localError && <div role="alert" className="alert alert-error">{localError}</div>}
          <Field label={t('set.new_value')}>
            {typeof all[edit] === 'boolean'
              ? <select value={draft} onChange={e => setDraft(e.target.value)}><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option></select>
              : <input value={draft} onChange={e => setDraft(e.target.value)} dir="ltr" inputMode={typeof all[edit] === 'number' ? 'decimal' : undefined} />}
          </Field>
          <Field label={t('set.reason')} hint={t('set.reason_hint')}><input value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={500} required /></Field>
          <div className="row"><button className="btn btn-primary">{t('common.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>{t('common.cancel')}</button></div>
        </form>
      )}
    </Page>
  );
}
