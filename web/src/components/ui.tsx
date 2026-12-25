import { cloneElement, isValidElement, ReactElement, ReactNode, useId } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api';
import { useI18n } from '../i18n';

/** Shows an API error as the server worded it (already in the reader's language), with a way forward when one exists. */
export function ErrorBox({ error }: { error: unknown }) {
  const { t, has } = useI18n();
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  // errors raised by the screen itself (status 0, no server text) carry a translation key: error.<code>
  const text = e && e.status === 0 && !e.message && has(`error.${e.code}`) ? t(`error.${e.code}`) : e?.code === 'network' ? t('error.network') : e?.code === 'staff_only' ? t('error.staff_only') : e?.message || t('error.generic');
  return (
    <div role="alert" className="alert alert-error">
      <span>{text}</span>
      {e?.code === 'mfa_enrollment_required' && <Link to="/account">{t('account.mfa.go')}</Link>}
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'ok' | 'warn'; children: ReactNode }) {
  return <div role="status" className={`alert alert-${kind}`}>{children}</div>;
}

/** A labelled input. The label names the input; the hint is linked as its description, so screen readers read both without mixing them. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId(); const hintId = `${id}-hint`;
  const input = isValidElement(children) ? cloneElement(children as ReactElement<any>, { id, 'aria-describedby': hint ? hintId : undefined }) : children;
  return <div className="field"><label className="field-label" htmlFor={id}>{label}</label>{input}{hint && <small className="field-hint" id={hintId}>{hint}</small>}</div>;
}

export function Page({ title, intro, actions, children }: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="page">
      <header className="page-head"><div><h1>{title}</h1>{intro && <p className="muted">{intro}</p>}</div>{actions}</header>
      {children}
    </section>
  );
}

export function Loading() { const { t } = useI18n(); return <p className="muted" aria-busy="true">{t('common.loading')}</p>; }

/** Formats a value by its unit in the reader's language. null means "cannot be measured" and is never shown as 0. */
export function formatValue(value: unknown, unit: string, locale: string, t: (k: string) => string): string {
  if (value === null || value === undefined) return t('bi.unmeasurable');
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  const f = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, o).format(n);
  switch (unit) {
    case 'DZD': return `${f({ minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('unit.dzd')}`;
    case 'percent': return `${f({ maximumFractionDigits: 1 })}%`;
    case 'minutes': return `${f({ maximumFractionDigits: 0 })} ${t('unit.minutes')}`;
    case 'points': return `${f({ maximumFractionDigits: 0 })} ${t('unit.points')}`;
    default: return f({ maximumFractionDigits: 0 });
  }
}
