import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { LOCALE, useI18n } from '../i18n';
import { ErrorBox, formatValue, Loading, Notice, Page } from '../components/ui';

interface Req { id: string; type: string; amount: string | null; reason: string | null; requested_by: string; requested_by_name: string; created_at: string; next_level: number; next_permission: string | null }

export function ApprovalsPage() {
  const { t, has, lang } = useI18n();
  const { profile, can } = useAuth();
  const [rows, setRows] = useState<Req[] | null>(null); const [error, setError] = useState<unknown>(null);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [rowError, setRowError] = useState<Record<string, unknown>>({}); const [done, setDone] = useState<string | null>(null);
  const load = useCallback(async () => { try { setRows(await api<Req[]>('GET', '/approvals/pending')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (r: Req, decision: 'approved' | 'rejected') => {
    setRowError(x => ({ ...x, [r.id]: null })); setDone(null);
    try {
      const out = await api<{ status: string }>('POST', `/approvals/${r.id}/decision`, { decision, comment: comments[r.id] || undefined });
      setDone(t(out.status === 'pending' ? 'appr.next_level' : decision === 'approved' ? 'appr.approved' : 'appr.rejected'));
      await load();
    } catch (e) { setRowError(x => ({ ...x, [r.id]: e })); }
  };
  const typeLabel = (type: string) => (has(`appr.type.${type}`) ? t(`appr.type.${type}`) : type);

  return (
    <Page title={t('appr.title')} intro={t('appr.intro')}>
      <ErrorBox error={error} />
      {done && <Notice kind="ok">{done}</Notice>}
      {!rows && !error && <Loading />}
      {rows && rows.length === 0 && <Notice>{t('appr.empty')}</Notice>}
      {rows && rows.length > 0 && (
        <ul className="list">
          {rows.map(r => {
            const mine = r.requested_by === profile?.id;
            const allowed = !!r.next_permission && can(r.next_permission);
            return (
              <li key={r.id} className="card approval" data-id={r.id}>
                <div className="approval-head">
                  <strong>{typeLabel(r.type)}</strong>
                  {r.amount !== null && <span className="badge">{formatValue(r.amount, 'DZD', LOCALE[lang], t)}</span>}
                  <span className="badge badge-muted">{t('appr.level', { n: r.next_level })}</span>
                </div>
                {r.reason && <p className="approval-reason">{r.reason}</p>}
                <p className="muted small">{t('appr.by', { name: r.requested_by_name, at: new Date(r.created_at).toLocaleString(LOCALE[lang]) })}</p>
                <ErrorBox error={rowError[r.id]} />
                {mine ? <Notice kind="warn">{t('appr.own')}</Notice> : !allowed ? <Notice>{t('appr.not_yours')}</Notice> : (
                  <div className="approval-actions">
                    <input aria-label={t('appr.comment')} placeholder={t('appr.comment')} value={comments[r.id] ?? ''} onChange={e => setComments(c => ({ ...c, [r.id]: e.target.value }))} maxLength={500} />
                    <button className="btn btn-primary" onClick={() => decide(r, 'approved')}>{t('appr.approve')}</button>
                    <button className="btn btn-danger" onClick={() => decide(r, 'rejected')}>{t('appr.reject')}</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
