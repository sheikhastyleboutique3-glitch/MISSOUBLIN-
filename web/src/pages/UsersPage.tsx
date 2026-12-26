import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { LANGUAGES, useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';

interface User { id: string; email: string | null; full_name: string; preferred_language: string; status: string; roles: { code: string; name: string; scopeType: string; scopeId: string | null }[] }
interface Role { code: string; name: string; permissions: string[] }
interface Branch { id: string; name: string }

/** Staff accounts. A role is never given here directly: the request goes to the approvals inbox and someone else decides it. */
export function UsersPage() {
  const { t } = useI18n(); const { can, profile } = useAuth();
  const [users, setUsers] = useState<User[] | null>(null); const [error, setError] = useState<unknown>(null);
  const [roles, setRoles] = useState<Role[]>([]); const [branches, setBranches] = useState<Branch[]>([]);
  const [open, setOpen] = useState<{ id: string; mode: 'role' | 'status' | 'reset' } | null>(null); const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => { try { setUsers(await api('GET', '/users?type=staff')); } catch (e) { setError(e); } }, []);
  useEffect(() => {
    load();
    if (can('identity.roles.request')) { api<Role[]>('GET', '/roles').then(setRoles).catch(() => setRoles([])); api<Branch[]>('GET', '/branches').then(setBranches).catch(() => setBranches([])); }
  }, [load, can]);
  return (
    <Page title={t('usr.title')} intro={t('usr.intro')}>
      <ErrorBox error={error} />
      {notice && <Notice kind="ok">{notice}</Notice>}
      {can('identity.users.create') && <NewUser onDone={async name => { setNotice(t('usr.created', { name })); await load(); }} />}
      {!users && !error && <Loading />}
      {users && (
        <table className="table"><thead><tr><th>{t('usr.name')}</th><th>{t('usr.email')}</th><th>{t('usr.roles')}</th><th>{t('usr.status')}</th><th /></tr></thead>
          <tbody>{users.map(u => (
            <tr key={u.id} data-id={u.id} className={u.status === 'active' ? '' : 'inactive'}>
              <td>{u.full_name}</td><td dir="ltr">{u.email}</td>
              <td>{u.roles.length ? u.roles.map(r => `${r.name}${r.scopeType === 'company' ? '' : ` (${branches.find(b => b.id === r.scopeId)?.name ?? t(`usr.scope.${r.scopeType}`)})`}`).join(t('common.list_sep')) : '—'}</td>
              <td>{t(`usr.st.${u.status}`)}</td>
              <td><div className="row">
                {can('identity.roles.request') && <button className="btn btn-small" onClick={() => setOpen({ id: u.id, mode: 'role' })}>{t('usr.request_role')}</button>}
                {can('identity.mfa.reset') && u.id !== profile?.id && u.status === 'active' && <button className="btn btn-small btn-ghost" onClick={() => setOpen({ id: u.id, mode: 'reset' })}>{t('pwr.issue')}</button>}
                {can('identity.users.suspend') && u.id !== profile?.id && <button className="btn btn-small btn-ghost" onClick={() => setOpen({ id: u.id, mode: 'status' })}>{u.status === 'active' ? t('usr.suspend') : t('usr.reactivate')}</button>}
              </div>
              {open?.id === u.id && open.mode === 'role' && <RoleRequest user={u} roles={roles} branches={branches} onDone={() => { setOpen(null); setNotice(t('usr.role_requested')); }} onCancel={() => setOpen(null)} />}
              {open?.id === u.id && open.mode === 'reset' && <ResetLink user={u} onCancel={() => setOpen(null)} />}
              {open?.id === u.id && open.mode === 'status' && <StatusChange user={u} onDone={async () => { setOpen(null); await load(); }} onCancel={() => setOpen(null)} />}
              </td>
            </tr>))}</tbody>
        </table>
      )}
    </Page>
  );
}

function NewUser({ onDone }: { onDone: (name: string) => Promise<void> }) {
  const { t } = useI18n();
  const [f, setF] = useState({ fullName: '', email: '', password: '', language: 'dz' }); const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => { e.preventDefault(); setError(null); try { await api('POST', '/users', { ...f, email: f.email.trim().toLowerCase() }); const n = f.fullName; setF({ fullName: '', email: '', password: '', language: f.language }); await onDone(n); } catch (x) { setError(x); } };
  return (
    <details className="card"><summary><strong>{t('usr.new')}</strong></summary>
      <form className="grid-form" onSubmit={submit} aria-label={t('usr.new')}>
        <ErrorBox error={error} />
        <Field label={t('usr.name')}><input value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} required minLength={2} maxLength={120} /></Field>
        <Field label={t('usr.email')}><input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} required dir="ltr" /></Field>
        <Field label={t('usr.first_password')} hint={t('usr.first_password_hint')}><input type="password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} required minLength={12} autoComplete="new-password" dir="ltr" /></Field>
        <Field label={t('common.language')}><select value={f.language} onChange={e => setF({ ...f, language: e.target.value })}>{LANGUAGES.map(l => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}</select></Field>
        <button className="btn btn-primary">{t('usr.create')}</button>
      </form>
    </details>
  );
}

function RoleRequest({ user, roles, branches, onDone, onCancel }: { user: User; roles: Role[]; branches: Branch[]; onDone: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [roleCode, setRole] = useState(''); const [scope, setScope] = useState<'company' | 'branch'>('company'); const [branch, setBranch] = useState(''); const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const role = roles.find(r => r.code === roleCode);
  const submit = async (e: FormEvent) => { e.preventDefault(); setError(null); try { await api('POST', '/role-requests', { userId: user.id, roleCode, scopeType: scope, scopeId: scope === 'branch' ? branch : undefined, reason }); onDone(); } catch (x) { setError(x); } };
  return (
    <form className="subform" onSubmit={submit} aria-label={t('usr.request_role')}>
      <ErrorBox error={error} />
      <Field label={t('usr.role')}><select value={roleCode} onChange={e => setRole(e.target.value)} required><option value="">—</option>{roles.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}</select></Field>
      {role && <details><summary className="small">{t('usr.role_allows', { n: role.permissions.length })}</summary><code className="small" dir="ltr">{role.permissions.join(', ')}</code></details>}
      <Field label={t('usr.scope')}><select value={scope} onChange={e => setScope(e.target.value as 'company' | 'branch')}><option value="company">{t('usr.scope.company')}</option><option value="branch">{t('usr.scope.branch')}</option></select></Field>
      {scope === 'branch' && <Field label={t('usr.branch')}><select value={branch} onChange={e => setBranch(e.target.value)} required><option value="">—</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
      <Field label={t('set.reason')}><input value={reason} onChange={e => setReason(e.target.value)} required minLength={3} maxLength={500} /></Field>
      <p className="small muted">{t('usr.role_note')}</p>
      <div className="row"><button className="btn btn-primary">{t('usr.send_request')}</button><button type="button" className="btn btn-ghost" onClick={onCancel}>{t('common.cancel')}</button></div>
    </form>
  );
}

function StatusChange({ user, onDone, onCancel }: { user: User; onDone: () => Promise<void>; onCancel: () => void }) {
  const { t } = useI18n(); const [reason, setReason] = useState(''); const [error, setError] = useState<unknown>(null);
  const next = user.status === 'active' ? 'suspended' : 'active';
  const submit = async (e: FormEvent) => { e.preventDefault(); setError(null); try { await api('PATCH', `/users/${user.id}/status`, { status: next, reason }); await onDone(); } catch (x) { setError(x); } };
  return (
    <form className="subform" onSubmit={submit} aria-label={next === 'suspended' ? t('usr.suspend') : t('usr.reactivate')}>
      <ErrorBox error={error} />
      {next === 'suspended' && <p className="small">{t('usr.suspend_note')}</p>}
      <Field label={t('set.reason')}><input value={reason} onChange={e => setReason(e.target.value)} required minLength={3} maxLength={500} /></Field>
      <div className="row"><button className={next === 'suspended' ? 'btn btn-danger' : 'btn btn-primary'}>{next === 'suspended' ? t('usr.suspend') : t('usr.reactivate')}</button><button type="button" className="btn btn-ghost" onClick={onCancel}>{t('common.cancel')}</button></div>
    </form>
  );
}

/** Issues a single-use reset link (24 hours) to hand to the person directly. The link is shown once and never stored in readable form. */
function ResetLink({ user, onCancel }: { user: User; onCancel: () => void }) {
  const { t } = useI18n(); const [reason, setReason] = useState(''); const [error, setError] = useState<unknown>(null); const [link, setLink] = useState<string | null>(null);
  const submit = async (e: FormEvent) => { e.preventDefault(); setError(null); try { const r = await api<any>('POST', `/users/${user.id}/password-reset-link`, { reason: reason.trim() }); setLink(`${window.location.origin}/reset#token=${r.token}`); } catch (x) { setError(x); } };
  if (link) return <div className="subform" data-reset-link><Notice kind="warn">{t('pwr.link_once')}</Notice><input aria-label={t('pwr.the_link')} dir="ltr" readOnly value={link} onFocus={e => e.target.select()} /><button type="button" className="btn btn-ghost" onClick={onCancel}>{t('common.back')}</button></div>;
  return (
    <form className="subform" onSubmit={submit} aria-label={t('pwr.issue')}>
      <ErrorBox error={error} /><p className="small">{t('pwr.issue_note')}</p>
      <Field label={t('set.reason')}><input value={reason} onChange={e => setReason(e.target.value)} required minLength={5} maxLength={500} /></Field>
      <div className="row"><button className="btn btn-primary">{t('pwr.issue')}</button><button type="button" className="btn btn-ghost" onClick={onCancel}>{t('common.cancel')}</button></div>
    </form>
  );
}
