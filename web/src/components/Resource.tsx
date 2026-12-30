import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { api, apiPage } from '../api';
import { useAuth } from '../auth';
import { LOCALE, useI18n } from '../i18n';
import { ErrorBox, Field, formatValue, Loading, Notice, Page } from './ui';

/**
 * One configurable screen for a list of records: filters, columns, a details panel, and actions with their own forms.
 * Every label is a translation key. An action appears only when the reader holds its permission and the row is in a state where it makes sense;
 * the server still checks both, and its refusal is shown on that row.
 */
export type Fmt = 'text' | 'money' | 'date' | 'datetime' | 'number' | 'bool' | `enum:${string}`;
export interface Column { key: string; label: string; fmt?: Fmt; ltr?: boolean; get?: (row: any) => unknown }
/** `l` is a translation key, or a name from the server when `raw` is set (branches, people, leave types). */
export interface Opt { value: string; l: string; raw?: boolean }
export interface FieldDef { name: string; label: string; type: 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'time' | 'month' | 'select' | 'checkbox'; required?: boolean; options?: Opt[]; min?: number; max?: number; minLength?: number; maxLength?: number; hint?: string; initial?: (row: any) => string | boolean; ltr?: boolean }
export interface Action { key: string; label: string; perm?: string[]; when?: (row: any, me: { id: string }) => boolean; method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: (row: any) => string; fields?: FieldDef[]; body?: (v: Record<string, any>, row: any) => unknown; then?: (result: any, row: any, v: Record<string, any>) => Promise<unknown>; done: string; danger?: boolean }
export interface Filter { name: string; label: string; options: Opt[] }
export interface ResourceConfig {
  title: string; intro?: string; path: string; rowKey: string; columns: Column[]; filters?: Filter[]; search?: { name: string; label: string };
  empty: string; actions?: Action[]; create?: { label: string; perm: string[]; path: string; fields: FieldDef[]; body?: (v: Record<string, any>) => unknown; done: string };
  detail?: (row: any, reload: () => Promise<void>) => ReactNode; pick?: (data: any) => any[]; note?: string;
  /** Shown inside a tab of a larger page: no page heading of its own. */
  embedded?: boolean;
}

/** Options for a fixed list of values; each label is `${prefix}${value}` (the i18n check verifies every label exists). */
export const opts = (prefix: string, values: string[]): Opt[] => values.map(v => ({ value: v, l: `${prefix}${v}` }));
/** Display format for a fixed list of values. Listing the values lets the i18n check verify that every label exists. */
export const enumOf = (prefix: string, values: string[]): Fmt => { void values; return `enum:${prefix}`; };

export function useFormat() {
  const { t, has, lang } = useI18n();
  return useCallback((v: unknown, fmt: Fmt = 'text'): string => {
    if (v === null || v === undefined || v === '') return '—';
    if (fmt === 'money') return formatValue(v, 'DZD', LOCALE[lang], t);
    if (fmt === 'number') return formatValue(v, 'count', LOCALE[lang], t);
    if (fmt === 'date') return String(v).slice(0, 10);
    if (fmt === 'datetime') return new Date(String(v)).toLocaleString(LOCALE[lang]);
    if (fmt === 'bool') return v ? t('common.yes') : t('common.no');
    if (fmt.startsWith('enum:')) { const k = `${fmt.slice(5)}${v}`; return has(k) ? t(k) : String(v); }
    return String(v);
  }, [t, has, lang]);
}

/** Turns form values into a request body: numbers become numbers, empty optional fields are left out, dates-with-time become ISO. */
export function toBody(fields: FieldDef[], v: Record<string, any>) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const x = v[f.name];
    if (f.type === 'checkbox') { out[f.name] = !!x; continue; }
    if (x === undefined || x === '') continue;
    out[f.name] = f.type === 'number' ? Number(x) : f.type === 'datetime' ? new Date(x).toISOString() : typeof x === 'string' ? x.trim() : x;
  }
  return out;
}

export function FormFields({ fields, values, set }: { fields: FieldDef[]; values: Record<string, any>; set: (n: string, v: any) => void }) {
  const { t } = useI18n();
  return <>{fields.map(f => {
    const common = { required: f.required, dir: f.ltr ? 'ltr' : undefined } as const;
    if (f.type === 'checkbox') return <label key={f.name} className="check"><input type="checkbox" checked={!!values[f.name]} onChange={e => set(f.name, e.target.checked)} /> {t(f.label)}</label>;
    const input = f.type === 'textarea' ? <textarea {...common} rows={3} value={values[f.name] ?? ''} minLength={f.minLength} maxLength={f.maxLength} onChange={e => set(f.name, e.target.value)} />
      : f.type === 'select' ? <select {...common} value={values[f.name] ?? ''} onChange={e => set(f.name, e.target.value)}><option value="">—</option>{f.options!.map(o => <option key={o.value} value={o.value}>{o.raw ? o.l : t(o.l)}</option>)}</select>
      : <input {...common} type={f.type === 'datetime' ? 'datetime-local' : f.type} step={f.type === 'number' ? 'any' : undefined} min={f.min} max={f.max} minLength={f.minLength} maxLength={f.maxLength} value={values[f.name] ?? ''} onChange={e => set(f.name, e.target.value)} />;
    return <Field key={f.name} label={t(f.label)} hint={f.hint ? t(f.hint) : undefined}>{input}</Field>;
  })}</>;
}

function ActionForm({ action, row, onDone, onCancel }: { action: Action; row: any; onDone: (msg: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useI18n();
  const fields = action.fields ?? [];
  const [values, setValues] = useState<Record<string, any>>(() => Object.fromEntries(fields.filter(f => f.initial).map(f => [f.name, f.initial!(row)])));
  const [error, setError] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(null); setBusy(true);
    try { const res = await api(action.method, action.path(row), action.body ? action.body(values, row) : toBody(fields, values)); if (action.then) await action.then(res, row, values); await onDone(t(action.done)); } catch (x) { setError(x); } finally { setBusy(false); }
  };
  return (
    <form className="subform" onSubmit={submit} aria-label={t(action.label)}>
      <ErrorBox error={error} />
      {fields.length === 0 && action.danger && <p className="small">{t('common.confirm_q')}</p>}
      <FormFields fields={fields} values={values} set={(n, v) => setValues(x => ({ ...x, [n]: v }))} />
      <div className="row"><button className={action.danger ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy}>{t(action.label)}</button><button type="button" className="btn btn-ghost" onClick={onCancel}>{t('common.cancel')}</button></div>
    </form>
  );
}

export function ResourcePage({ config }: { config: ResourceConfig }) {
  const { t } = useI18n(); const { can, profile } = useAuth(); const fmt = useFormat();
  const [rows, setRows] = useState<any[] | null>(null); const [error, setError] = useState<unknown>(null);
  const [filters, setFilters] = useState<Record<string, string>>({}); const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ id: string; kind: string } | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const query = new URLSearchParams(Object.entries({ ...filters, ...(config.search && q ? { [config.search.name]: q } : {}) }).filter(([, v]) => v)).toString();
  const path = `${config.path}${query ? (config.path.includes('?') ? '&' : '?') + query : ''}`;
  const [page, setPage] = useState(1); const [more, setMore] = useState(false);
  useEffect(() => { setPage(1); }, [path]);                     // a new filter or search starts again at page 1
  const load = useCallback(async () => { setError(null); try { const { data: d, hasMore } = await apiPage(path, page); setRows(config.pick ? config.pick(d) : d); setMore(hasMore); } catch (e) { setError(e); } }, [path, config, page]);
  useEffect(() => { load(); }, [load]);
  const done = async (m: string) => { setOpen(null); setMsg(m); await load(); };
  const allowed = (perm?: string[]) => !perm || perm.length === 0 || can(...perm); // an empty list means any signed-in staff member (the server still decides)
  const actions = (row: any) => (config.actions ?? []).filter(a => allowed(a.perm) && (!a.when || a.when(row, { id: profile?.id ?? '' })));

  // a plain function, not a component: a component defined here would be new on every render and wipe the forms inside it
  const wrap = (children: ReactNode) => config.embedded
    ? <div className="embedded">{config.intro && <p className="muted">{t(config.intro)}</p>}{children}</div>
    : <Page title={t(config.title)} intro={config.intro ? t(config.intro) : undefined}>{children}</Page>;
  return wrap(
    <>
      {config.note && <Notice>{t(config.note)}</Notice>}
      {msg && <Notice kind="ok">{msg}</Notice>}
      {config.create && allowed(config.create.perm) && <CreateForm create={config.create} onDone={done} />}
      {(config.filters || config.search) && (
        <form className="filters" onSubmit={e => { e.preventDefault(); load(); }}>
          {config.filters?.map(f => <Field key={f.name} label={t(f.label)}><select value={filters[f.name] ?? ''} onChange={e => setFilters(x => ({ ...x, [f.name]: e.target.value }))}><option value="">{t('common.all')}</option>{f.options.map(o => <option key={o.value} value={o.value}>{o.raw ? o.l : t(o.l)}</option>)}</select></Field>)}
          {config.search && <Field label={t(config.search.label)}><input type="search" value={q} onChange={e => setQ(e.target.value)} /></Field>}
        </form>
      )}
      <ErrorBox error={error} />
      {!rows && !error && <Loading />}
      {rows && rows.length === 0 && <Notice>{t(config.empty)}</Notice>}
      {rows && rows.length > 0 && (
        <div className="table-wrap"><table className="table">
          <thead><tr>{config.columns.map(c => <th key={c.key}>{t(c.label)}</th>)}<th /></tr></thead>
          <tbody>{rows.map(row => {
            const id = String(row[config.rowKey]); const acts = actions(row);
            return [
              <tr key={id} data-row={id}>
                {config.columns.map(c => <td key={c.key} dir={c.ltr ? 'ltr' : undefined}>{fmt(c.get ? c.get(row) : row[c.key], c.fmt)}</td>)}
                <td><div className="row">
                  {config.detail && <button className="btn btn-small btn-ghost" aria-expanded={open?.id === id && open.kind === 'detail'} onClick={() => setOpen(open?.id === id && open.kind === 'detail' ? null : { id, kind: 'detail' })}>{t('common.details')}</button>}
                  {acts.map(a => <button key={a.key} className={a.danger ? 'btn btn-small btn-danger-ghost' : 'btn btn-small'} onClick={() => { setMsg(null); setOpen({ id, kind: a.key }); }}>{t(a.label)}</button>)}
                </div></td>
              </tr>,
              open?.id === id && <tr key={`${id}-open`} className="open-row"><td colSpan={config.columns.length + 1}>
                {open.kind === 'detail' ? config.detail!(row, load) : (() => { const a = acts.find(x => x.key === open.kind); return a ? <ActionForm action={a} row={row} onDone={done} onCancel={() => setOpen(null)} /> : null; })()}
              </td></tr>,
            ];
          })}</tbody>
        </table></div>
      )}
      {(page > 1 || more) && <nav className="row pager" aria-label={t('page.nav')}>
        <button type="button" className="btn btn-small btn-ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('page.prev')}</button>
        <span className="small">{t('page.n', { n: page })}</span>
        <button type="button" className="btn btn-small btn-ghost" disabled={!more} onClick={() => setPage(p => p + 1)}>{t('page.next')}</button>
      </nav>}
    </>
  );
}

function CreateForm({ create, onDone }: { create: NonNullable<ResourceConfig['create']>; onDone: (m: string) => Promise<void> }) {
  const { t } = useI18n(); const [values, setValues] = useState<Record<string, any>>({}); const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => { e.preventDefault(); setError(null); try { await api('POST', create.path, create.body ? create.body(values) : toBody(create.fields, values)); setValues({}); await onDone(t(create.done)); } catch (x) { setError(x); } };
  return (
    <details className="card"><summary><strong>{t(create.label)}</strong></summary>
      <form className="grid-form" onSubmit={submit} aria-label={t(create.label)}><ErrorBox error={error} /><FormFields fields={create.fields} values={values} set={(n, v) => setValues(x => ({ ...x, [n]: v }))} /><button className="btn btn-primary">{t(create.label)}</button></form>
    </details>
  );
}

/** Small helper for details panels: a definition list of label/value pairs. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  const { t } = useI18n();
  return <dl className="facts">{items.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{v ?? '—'}</dd></div>)}</dl>;
}

/** Loads a record for a details panel. */
export function useRecord<T = any>(path: string) {
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState<unknown>(null);
  const load = useCallback(async () => { try { setData(await api<T>('GET', path)); } catch (e) { setError(e); } }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, error, load };
}
