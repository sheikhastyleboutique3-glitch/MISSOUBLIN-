import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { ChatLog, ChatMsg, CHAT_POLL_MS, mergeMessages } from '../components/Chat';
import { ErrorBox, Field, Loading, Notice, Page } from '../components/ui';
import { opts } from '../components/Resource';

/** The queue is refreshed less often than an open conversation. */
export const QUEUE_POLL_MS = 10_000;
const TICKET_CAT = ['order_problem', 'delivery_delay', 'missing_parcel', 'damaged_goods', 'payment', 'refund', 'merchant_complaint', 'driver_complaint', 'account_problem', 'technical_issue', 'other'];
const OUTCOMES = ['resolved', 'no_response', 'ticket_created', 'other'];
const STATUSES = ['waiting_agent', 'with_agent', 'closed'];
/** Permissions per queue, the same as the server's. They only decide which buttons are shown; the server checks every action. */
const PERM = { support: { work: 'support.work', assign: 'support.assign', supervise: 'support.supervise' }, dispatch: { work: 'dispatch.manage', assign: 'dispatch.manage', supervise: 'dispatch.manage' } } as const;
type Queue = keyof typeof PERM;

export function ChatPage() {
  const { t } = useI18n();
  const [status, setStatus] = useState(''); const [mine, setMine] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null); const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const q = new URLSearchParams(); if (status) q.set('status', status); if (mine) q.set('mine', 'true');
    try { setRows(await api('GET', `/admin/chat/queue${q.toString() ? `?${q}` : ''}`)); setErr(null); } catch (x) { setErr(x); }
  }, [status, mine]);
  useEffect(() => { load(); const h = setInterval(load, QUEUE_POLL_MS); return () => clearInterval(h); }, [load]);
  const current = rows?.find(r => r.id === open) ?? null;
  return <Page title={t('chat.console')} intro={t('chat.console_intro')}>
    <div className="row" role="group" aria-label={t('chat.filters')}>
      <Field label={t('f.status')}><select value={status} onChange={e => setStatus(e.target.value)}><option value="">{t('chat.open_ones')}</option>{STATUSES.map(s => <option key={s} value={s}>{t(`chat.st.${s}`)}</option>)}</select></Field>
      <label className="check"><input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} /> {t('chat.mine')}</label>
    </div>
    <ErrorBox error={err} />
    <div className="chat-console">
      <section aria-label={t('chat.queue')}>
        {!rows ? <Loading /> : rows.filter(r => status || r.status !== 'closed').length === 0 ? <Notice>{t('chat.queue_empty')}</Notice> :
          <ul className="list">{rows.filter(r => status || r.status !== 'closed').map(r => <li key={r.id} data-conv={r.id}>
            <button className={`card chat-row${open === r.id ? ' active' : ''}`} aria-pressed={open === r.id} onClick={() => setOpen(r.id)}>
              <span className="approval-head"><span className="badge">{t(`chat.q.${r.queue}`)}</span><span>{t(`chat.req.${r.requester_type}`)}</span>
                <span className={r.status === 'waiting_agent' ? 'badge badge-warn' : 'badge badge-muted'}>{t(`chat.st.${r.status}`)}</span>
                {r.priority === 'urgent' && <span className="badge badge-danger">{t('tk.pri.urgent')}</span>}
                {r.unread > 0 && <span className="badge badge-danger" data-unread>{t('chat.unread', { n: r.unread })}</span>}</span>
              {r.last_message && <span className="small muted chat-preview" dir="auto">{r.last_message}</span>}
            </button></li>)}</ul>}
      </section>
      {current ? <ConversationView key={current.id} row={current} onChange={load} /> : <p className="muted">{t('chat.pick')}</p>}
    </div>
  </Page>;
}

function ConversationView({ row, onChange }: { row: any; onChange: () => Promise<void> }) {
  const { t } = useI18n(); const { can, profile } = useAuth(); const perm = PERM[row.queue as Queue] ?? PERM.support;
  const [messages, setMessages] = useState<ChatMsg[]>([]); const [info, setInfo] = useState<{ status: string; assigneeId: string | null; priority: string; ticketId: string | null; seen: number }>({ status: row.status, assigneeId: row.assignee_id, priority: row.priority, ticketId: row.ticket_id, seen: 0 });
  const [body, setBody] = useState(''); const [internal, setInternal] = useState(false); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<'' | 'escalate' | 'transfer' | 'ticket' | 'close'>(''); const [v, setV] = useState<Record<string, string>>({}); const [done, setDone] = useState<string | null>(null);
  const [people, setPeople] = useState<{ id: string; full_name: string }[]>([]); const [ticketNo, setTicketNo] = useState<string | null>(null);
  const msgs = useRef<ChatMsg[]>([]); msgs.current = messages;
  const poll = useCallback(async () => {
    try {
      const after = msgs.current.length ? Number(msgs.current[msgs.current.length - 1].id) : 0;
      const r = await api<any>('GET', `/admin/chat/${row.id}/messages?after=${after}`);
      setMessages(m => mergeMessages(m, r.messages)); setInfo({ status: r.status, assigneeId: r.assigneeId ?? null, priority: r.priority, ticketId: r.ticketId ?? null, seen: r.requesterReadUpTo ?? 0 });
    } catch (x) { setErr(x); }
  }, [row.id]);
  const closed = info.status === 'closed';
  useEffect(() => { poll(); if (closed) return; const h = setInterval(poll, CHAT_POLL_MS); return () => clearInterval(h); }, [poll, closed]);
  useEffect(() => { if (panel === 'transfer' && !people.length) api<any[]>('GET', '/staff/directory').then(setPeople).catch(() => setPeople([])); }, [panel, people.length]);

  const supervisor = can(perm.supervise); const mineNow = info.assigneeId === profile?.id;
  const mayReply = can(perm.work) && (mineNow || supervisor) && !closed;
  const mayClaim = can(perm.work) && !closed && !mineNow && !info.assigneeId && (info.priority !== 'urgent' || supervisor);
  const run = async (fn: () => Promise<unknown>, msg?: string) => { setErr(null); setDone(null); setBusy(true); try { await fn(); setPanel(''); setV({}); if (msg) setDone(msg); await poll(); await onChange(); } catch (x) { setErr(x); } finally { setBusy(false); } };
  const send = (e: FormEvent) => { e.preventDefault(); const text = body.trim(); if (!text) return; run(async () => { await api('POST', `/admin/chat/${row.id}/messages`, { body: text, ...(internal ? { internal: true } : {}) }); setBody(''); setInternal(false); }); };
  const set = (k: string) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (panel === 'escalate') run(() => api('POST', `/admin/chat/${row.id}/escalate`, { reason: v.reason.trim() }), 'chat.escalated');
    if (panel === 'transfer') run(() => api('POST', `/admin/chat/${row.id}/transfer`, { assigneeId: v.assigneeId, reason: v.reason.trim() }), 'chat.transferred');
    if (panel === 'ticket') run(async () => { const r = await api<any>('POST', `/admin/chat/${row.id}/ticket`, { category: v.category, ...(v.subject?.trim() ? { subject: v.subject.trim() } : {}) }); setTicketNo(r.ticketNo); });
    if (panel === 'close') run(() => api('POST', `/admin/chat/${row.id}/close`, { outcome: v.outcome, ...(v.note?.trim() ? { note: v.note.trim() } : {}) }), 'chat.closed_ok');
  };
  return <section className="card chat-box" aria-label={t('chat.conversation')} data-open={row.id}>
    <div className="approval-head"><h2>{t(`chat.req.${row.requester_type}`)}</h2><span className="badge">{t(`chat.st.${info.status}`)}</span>
      {info.priority === 'urgent' && <span className="badge badge-danger">{t('tk.pri.urgent')}</span>}
      {info.ticketId && <span className="badge badge-muted">{t('chat.has_ticket')}</span>}
      <span className="small muted">{info.assigneeId ? (mineNow ? t('chat.yours') : t('chat.taken')) : t('chat.unassigned')}</span></div>
    <ErrorBox error={err} />{done && <Notice kind="ok">{t(done)}</Notice>}
    <ChatLog messages={messages} mine="agent" seenUpTo={info.seen} />
    {mayClaim && <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api('POST', `/admin/chat/${row.id}/claim`))}>{t('chat.claim')}</button>}
    {!closed && info.priority === 'urgent' && !info.assigneeId && !supervisor && <Notice kind="warn">{t('chat.supervisor_only')}</Notice>}
    {mayReply && <form className="chat-send" onSubmit={send} aria-label={t('chat.send_form')}>
      <input aria-label={t('chat.write')} value={body} onChange={e => setBody(e.target.value)} maxLength={3000} required dir="auto" />
      <label className="check small"><input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} /> {t('chat.internal')}</label>
      <button className="btn btn-primary" disabled={busy}>{t('tk.send')}</button></form>}
    {!closed && <div className="row">
      {mayReply && <button className="btn btn-small btn-ghost" aria-expanded={panel === 'escalate'} onClick={() => setPanel(panel === 'escalate' ? '' : 'escalate')}>{t('chat.escalate')}</button>}
      {can(perm.assign) && <button className="btn btn-small btn-ghost" aria-expanded={panel === 'transfer'} onClick={() => setPanel(panel === 'transfer' ? '' : 'transfer')}>{t('chat.transfer')}</button>}
      {mayReply && !info.ticketId && <button className="btn btn-small btn-ghost" aria-expanded={panel === 'ticket'} onClick={() => setPanel(panel === 'ticket' ? '' : 'ticket')}>{t('chat.to_ticket')}</button>}
      {mayReply && <button className="btn btn-small btn-ghost" aria-expanded={panel === 'close'} onClick={() => setPanel(panel === 'close' ? '' : 'close')}>{t('chat.close')}</button>}
    </div>}
    {ticketNo && <Notice kind="ok">{t('chat.ticket_no', { no: ticketNo })}</Notice>}
    {panel && <form className="subform" onSubmit={submit} aria-label={t(`chat.${panel === 'ticket' ? 'to_ticket' : panel}`)}>
      {panel === 'transfer' && <Field label={t('it.assignee')} hint={t('chat.transfer_hint')}><select value={v.assigneeId ?? ''} onChange={set('assigneeId')} required><option value="">—</option>{people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>}
      {(panel === 'escalate' || panel === 'transfer') && <Field label={t('f.reason')}><input value={v.reason ?? ''} onChange={set('reason')} required minLength={3} maxLength={300} /></Field>}
      {panel === 'ticket' && <><Field label={t('tk.category')}><select value={v.category ?? ''} onChange={set('category')} required><option value="">—</option>{opts('tk.cat.', TICKET_CAT).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select></Field>
        <Field label={t('tk.subject')}><input value={v.subject ?? ''} onChange={set('subject')} maxLength={150} /></Field></>}
      {panel === 'close' && <><Field label={t('chat.outcome')}><select value={v.outcome ?? ''} onChange={set('outcome')} required><option value="">—</option>{OUTCOMES.map(o => <option key={o} value={o}>{t(`chat.out.${o}`)}</option>)}</select></Field>
        <Field label={t('chat.close_note')}><input value={v.note ?? ''} onChange={set('note')} maxLength={500} /></Field></>}
      <button className="btn btn-primary" disabled={busy}>{t(`chat.${panel === 'ticket' ? 'to_ticket' : panel}`)}</button></form>}
  </section>;
}
