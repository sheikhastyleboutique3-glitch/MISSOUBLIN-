import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Notice } from './ui';

/** "Forgot password" for customers, merchants and drivers: a code by SMS to the account's phone, then a new password. */
export function ForgotPassword({ minLength }: { minLength: number }) {
  const { t } = useI18n();
  const [phone, setPhone] = useState(''); const [sent, setSent] = useState(false); const [code, setCode] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [err, setErr] = useState<unknown>(null); const [done, setDone] = useState(false); const [mismatch, setMismatch] = useState(false); const [busy, setBusy] = useState(false);
  const ask = async (e?: FormEvent) => { e?.preventDefault(); setErr(null); setBusy(true); try { await api('POST', '/auth/password/forgot', { phone: phone.trim() }); setSent(true); } catch (x) { setErr(x); } finally { setBusy(false); } };
  const reset = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setMismatch(pw !== pw2); if (pw !== pw2) return; setBusy(true);
    try { await api('POST', '/auth/password/reset', { phone: phone.trim(), code: code.trim(), password: pw }); setDone(true); } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  if (done) return <section className="card narrow"><Notice kind="ok">{t('pwr.done')}</Notice><Link to="/login">{t('shop.login.link')}</Link></section>;
  return <section className="card narrow"><h1>{t('pwr.title')}</h1><ErrorBox error={err} />
    {!sent ? <form onSubmit={ask} aria-label={t('pwr.title')}><p className="small muted">{t('pwr.intro')}</p>
      <Field label={t('shop.phone')}><input type="tel" dir="ltr" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} required maxLength={30} /></Field>
      <button className="btn btn-primary btn-block" disabled={busy}>{t('pwr.send')}</button></form>
    : <form onSubmit={reset} aria-label={t('pwr.new')}><Notice>{t('pwr.sent')}</Notice>
      <Field label={t('shop.verify.code')}><input inputMode="numeric" dir="ltr" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value)} required /></Field>
      <Field label={t('pwr.password')} hint={t('pwr.min', { n: minLength })}><input type="password" autoComplete="new-password" minLength={minLength} maxLength={200} value={pw} onChange={e => setPw(e.target.value)} required /></Field>
      <Field label={t('pwr.password2')}><input type="password" autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)} required /></Field>
      {mismatch && <Notice kind="warn">{t('pwr.mismatch')}</Notice>}
      <button className="btn btn-primary btn-block" disabled={busy}>{t('pwr.save')}</button>
      <button type="button" className="btn btn-ghost" onClick={() => ask()}>{t('shop.verify.resend')}</button></form>}
    <p><Link to="/login">{t('common.back')}</Link></p></section>;
}

/** Reads the token from the address fragment (#token=…): a fragment is never sent to the server, so it cannot end up in logs. */
export const tokenFromHash = (hash: string) => new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';

/** Staff: set a new password from a single-use link an administrator handed over. */
export function ResetLinkPage() {
  const { t } = useI18n(); const token = tokenFromHash(window.location.hash);
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr] = useState<unknown>(null); const [done, setDone] = useState(false); const [mismatch, setMismatch] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); setMismatch(pw !== pw2); if (pw !== pw2) return; try { await api('POST', '/auth/password/reset-link', { token, password: pw }); window.history.replaceState(null, '', window.location.pathname); setDone(true); } catch (x) { setErr(x); } };
  return <div className="login"><div className="login-card"><div className="login-brand"><img src="/favicon.svg" alt="" width="56" height="56" /><h1>MISSOUBLIN</h1></div>
    <h2>{t('pwr.title')}</h2><ErrorBox error={err} />
    {done ? <><Notice kind="ok">{t('pwr.done')}</Notice><Link to="/login">{t('login.submit')}</Link></>
      : !token ? <Notice kind="warn">{t('pwr.no_token')}</Notice>
      : <form onSubmit={submit} aria-label={t('pwr.new')}>
        <Field label={t('pwr.password')} hint={t('pwr.min', { n: 12 })}><input type="password" dir="ltr" autoComplete="new-password" minLength={12} maxLength={200} value={pw} onChange={e => setPw(e.target.value)} required /></Field>
        <Field label={t('pwr.password2')}><input type="password" dir="ltr" autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)} required /></Field>
        {mismatch && <Notice kind="warn">{t('pwr.mismatch')}</Notice>}
        <button className="btn btn-primary">{t('pwr.save')}</button></form>}
  </div></div>;
}
