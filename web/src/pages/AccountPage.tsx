import { FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Notice, Page } from '../components/ui';
import { MyInterviews } from './hr';
import { MyAuditWork, MyPolicies } from './corporate';

export function AccountPage() {
  const { t } = useI18n();
  const { profile, reload, logout } = useAuth();
  return (
    <Page title={t('account.title')}>
      <section className="card">
        <h2>{profile?.fullName}</h2>
        <p className="muted" dir="ltr">{profile?.email}</p>
        <p>{t('account.roles')}: {profile?.roles.map(r => r.name).join(t('common.list_sep')) || '—'}</p>
      </section>
      <MyPolicies />
      <MyAuditWork />
      <MyInterviews />
      <Mfa enabled={!!profile?.mfaEnabled} onChange={reload} />
      <Password onDone={logout} />
    </Page>
  );
}

function Mfa({ enabled, onChange }: { enabled: boolean; onChange: () => Promise<void> }) {
  const { t } = useI18n();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState(''); const [codes, setCodes] = useState<string[] | null>(null); const [error, setError] = useState<unknown>(null);
  const begin = async () => { setError(null); try { setSetup(await api('POST', '/me/mfa/setup')); } catch (e) { setError(e); } };
  const enable = async (e: FormEvent) => { e.preventDefault(); setError(null); try { const r = await api<{ recoveryCodes: string[] }>('POST', '/me/mfa/enable', { code: code.trim() }); setCodes(r.recoveryCodes); setSetup(null); setCode(''); await onChange(); } catch (err) { setError(err); } };
  return (
    <section className="card">
      <h2>{t('account.mfa.title')}</h2>
      <ErrorBox error={error} />
      {codes && (
        <div className="alert alert-warn" role="status">
          <p><strong>{t('account.mfa.codes_title')}</strong> {t('account.mfa.codes_note')}</p>
          <ul className="codes" dir="ltr">{codes.map(c => <li key={c}><code>{c}</code></li>)}</ul>
        </div>
      )}
      {enabled && !codes && <Notice kind="ok">{t('account.mfa.on')}</Notice>}
      {!enabled && !setup && <><p>{t('account.mfa.off')}</p><button className="btn btn-primary" onClick={begin}>{t('account.mfa.start')}</button></>}
      {setup && (
        <form onSubmit={enable}>
          <p>{t('account.mfa.step1')}</p>
          <p><code className="secret" dir="ltr">{setup.secret}</code></p>
          <details><summary>{t('account.mfa.link')}</summary><code className="small" dir="ltr">{setup.otpauthUrl}</code></details>
          <Field label={t('account.mfa.step2')}><input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required dir="ltr" /></Field>
          <button className="btn btn-primary">{t('account.mfa.enable')}</button>
        </form>
      )}
    </section>
  );
}

function Password({ onDone }: { onDone: () => Promise<void> }) {
  const { t } = useI18n();
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [again, setAgain] = useState('');
  const [error, setError] = useState<unknown>(null); const [mismatch, setMismatch] = useState(false); const [ok, setOk] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(null); setMismatch(next !== again); if (next !== again) return;
    try { await api('POST', '/me/password', { currentPassword: cur, newPassword: next }); setOk(true); setTimeout(() => { onDone(); }, 1500); } catch (err) { setError(err); }
  };
  return (
    <section className="card">
      <h2>{t('account.pw.title')}</h2>
      <p className="muted">{t('account.pw.note')}</p>
      <ErrorBox error={error} />
      {mismatch && <div role="alert" className="alert alert-error">{t('account.pw.mismatch')}</div>}
      {ok && <Notice kind="ok">{t('account.pw.done')}</Notice>}
      <form onSubmit={submit}>
        <Field label={t('account.pw.current')}><input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" required dir="ltr" /></Field>
        <Field label={t('account.pw.new')} hint={t('account.pw.rule')}><input type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" minLength={12} required dir="ltr" /></Field>
        <Field label={t('account.pw.again')}><input type="password" value={again} onChange={e => setAgain(e.target.value)} autoComplete="new-password" required dir="ltr" /></Field>
        <button className="btn btn-primary">{t('account.pw.submit')}</button>
      </form>
    </section>
  );
}
