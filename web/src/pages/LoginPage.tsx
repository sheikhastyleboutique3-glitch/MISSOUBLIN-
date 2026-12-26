import { FormEvent, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { LANGUAGES, Lang, useI18n } from '../i18n';
import { ErrorBox, Field } from '../components/ui';

export function LoginPage() {
  const { profile, login, completeMfa } = useAuth();
  const { t, lang, setLang } = useI18n();
  const [identifier, setIdentifier] = useState(''); const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null); const [code, setCode] = useState('');
  const [error, setError] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (profile) return <Navigate to="/" replace />;

  const run = async (e: FormEvent, fn: () => Promise<void>) => { e.preventDefault(); setBusy(true); setError(null); try { await fn(); } catch (err) { setError(err); } finally { setBusy(false); } };
  const submitLogin = (e: FormEvent) => run(e, async () => { const r = await login(identifier.trim(), password); if ('mfaToken' in r) setMfaToken(r.mfaToken); setPassword(''); });
  const submitCode = (e: FormEvent) => run(e, async () => { await completeMfa(mfaToken!, code.trim()); });

  return (
    <div className="login">
      <div className="login-card">
        <div className="login-brand"><img src="/favicon.svg" alt="" width="56" height="56" /><h1>MISSOUBLIN</h1><p>{t('brand.subtitle')}</p></div>
        <select aria-label={t('common.language')} value={lang} onChange={e => setLang(e.target.value as Lang)}>{LANGUAGES.map(l => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}</select>
        <ErrorBox error={error} />
        {!mfaToken ? (
          <form onSubmit={submitLogin}>
            <Field label={t('login.identifier')}><input value={identifier} onChange={e => setIdentifier(e.target.value)} autoComplete="username" required dir="ltr" /></Field>
            <Field label={t('login.password')}><input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required dir="ltr" /></Field>
            <button className="btn btn-primary" disabled={busy}>{busy ? t('common.wait') : t('login.submit')}</button>
            <p className="small muted">{t('pwr.staff_forgot')}</p>
          </form>
        ) : (
          <form onSubmit={submitCode}>
            <p>{t('login.mfa_intro')}</p>
            <Field label={t('login.mfa_code')} hint={t('login.mfa_hint')}><input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required dir="ltr" /></Field>
            <button className="btn btn-primary" disabled={busy}>{busy ? t('common.wait') : t('login.verify')}</button>
            <button type="button" className="btn btn-ghost" onClick={() => { setMfaToken(null); setCode(''); }}>{t('common.back')}</button>
          </form>
        )}
      </div>
    </div>
  );
}
