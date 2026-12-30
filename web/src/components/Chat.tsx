import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import { ErrorBox, Field, Notice } from './ui';

/** How often an open chat asks the server for new messages. Only messages after the last one seen are fetched. */
export const CHAT_POLL_MS = 5_000;
export type ChatMsg = { id: number | string; sender_type: 'requester' | 'bot' | 'agent' | 'system'; body: string; created_at: string; internal?: boolean };

/** Adds new messages, ignoring any already shown (a reply and a poll can return the same message). */
export function mergeMessages(old: ChatMsg[], add: ChatMsg[]): ChatMsg[] {
  const seen = new Set(old.map(m => String(m.id)));
  return [...old, ...add.filter(m => !seen.has(String(m.id)))].sort((a, b) => Number(a.id) - Number(b.id));
}
const lastId = (ms: ChatMsg[]) => (ms.length ? Number(ms[ms.length - 1].id) : 0);
const isGone = (x: unknown) => x instanceof ApiError && (x.status === 404 || x.code === 'conversation_not_found');

/** The messages of one conversation, newest at the bottom. `mine` is the sender type of the person looking. */
export function ChatLog({ messages, mine, seenUpTo }: { messages: ChatMsg[]; mine: 'requester' | 'agent'; seenUpTo: number }) {
  const { t } = useI18n(); const end = useRef<HTMLLIElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [messages.length]);
  return <ol className="chat-log" role="log" aria-live="polite" aria-label={t('chat.messages')}>
    {messages.map(m => <li key={m.id} data-sender={m.sender_type} data-internal={m.internal ? '1' : undefined}
      className={`chat-msg chat-${m.sender_type === mine ? 'mine' : m.sender_type}${m.internal ? ' chat-internal' : ''}`}>
      <span className="chat-who small">{m.internal ? t('chat.internal_note') : m.sender_type === mine ? t('chat.you') : t(`chat.from.${m.sender_type}`)}</span>
      <span dir="auto" className="chat-body">{m.body}</span>
      <span className="chat-meta small muted">{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{m.sender_type === mine && !m.internal && Number(m.id) <= seenUpTo ? ` · ${t('chat.seen')}` : ''}</span>
    </li>)}
    <li ref={end} aria-hidden="true" className="chat-end" />
  </ol>;
}

/**
 * Live chat for customers (to the assistant, then support), merchants (to support) and drivers (to dispatch).
 * `base` is the app's API prefix: /shop, /merchant or /driver. The open conversation is remembered on this device so the app
 * can come back to it; the server decides who may read and answer it.
 */
export function ChatBox({ base }: { base: '/shop' | '/merchant' | '/driver' }) {
  const { t } = useI18n(); const KEY = `msb.chat${base.replace('/', '.')}`;
  const [id, setId] = useState<string | null>(() => localStorage.getItem(KEY));
  const [status, setStatus] = useState<string | null>(null); const [messages, setMessages] = useState<ChatMsg[]>([]); const [seen, setSeen] = useState(0);
  const [body, setBody] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const [rating, setRating] = useState('5'); const [comment, setComment] = useState(''); const [rated, setRated] = useState(false);
  const msgs = useRef<ChatMsg[]>([]); msgs.current = messages;

  const forget = useCallback(() => { localStorage.removeItem(KEY); setId(null); setStatus(null); setMessages([]); setSeen(0); setRated(false); setComment(''); }, [KEY]);
  const poll = useCallback(async (cid: string) => {
    try {
      const r = await api<{ messages: ChatMsg[]; agentReadUpTo: number; status: string }>('GET', `${base}/chat/${cid}/messages?after=${lastId(msgs.current)}`);
      setMessages(m => mergeMessages(m, r.messages)); setSeen(r.agentReadUpTo ?? 0); setStatus(r.status ?? null);
    } catch (x) { if (isGone(x)) forget(); else setErr(x); }
  }, [base, forget]);
  useEffect(() => {
    if (!id) return;
    poll(id);
    if (status === 'closed') return;
    const h = setInterval(() => poll(id), CHAT_POLL_MS); return () => clearInterval(h);
  }, [id, status, poll]);

  const run = async (fn: () => Promise<void>) => { setErr(null); setBusy(true); try { await fn(); } catch (x) { if (x instanceof ApiError && x.code === 'chat_closed') setStatus('closed'); else setErr(x); } finally { setBusy(false); } };
  const start = () => run(async () => { const c = await api<{ id: string; status: string }>('POST', `${base}/chat`); localStorage.setItem(KEY, c.id); setMessages([]); setStatus(c.status); setId(c.id); });
  const send = (e: FormEvent) => { e.preventDefault(); const text = body.trim(); if (!text || !id) return; run(async () => { const out = await api<ChatMsg[]>('POST', `${base}/chat/${id}/messages`, { body: text }); setBody(''); setMessages(m => mergeMessages(m, out)); await poll(id); }); };
  const human = () => run(async () => { const r = await api<{ status: string }>('POST', `${base}/chat/${id}/human`); setStatus(r.status); await poll(id!); });
  const close = () => run(async () => { await api('POST', `${base}/chat/${id}/close`); setStatus('closed'); await poll(id!); });
  const rate = (e: FormEvent) => { e.preventDefault(); run(async () => {
    try { await api('POST', `${base}/chat/${id}/rating`, { rating: Number(rating), ...(comment.trim() ? { comment: comment.trim() } : {}) }); }
    catch (x) { if (!(x instanceof ApiError && x.code === 'already_rated')) throw x; }
    setRated(true);
  }); };

  if (!id) return <section className="card chat-box" aria-label={t('chat.title')}><h2>{t('chat.title')}</h2><p className="small muted">{t(`chat.intro${base.replace('/', '.')}`)}</p><ErrorBox error={err} />
    <button className="btn btn-primary btn-block" disabled={busy} onClick={start}>{t('chat.start')}</button></section>;
  const closed = status === 'closed';
  return <section className="card chat-box" aria-label={t('chat.title')} data-status={status ?? ''}>
    <div className="approval-head"><h2>{t('chat.title')}</h2>{status && <span className={closed ? 'badge badge-muted' : 'badge'}>{t(`chat.st.${status}`)}</span>}</div>
    <ErrorBox error={err} />
    <ChatLog messages={messages} mine="requester" seenUpTo={seen} />
    {!closed && <form className="chat-send" onSubmit={send} aria-label={t('chat.send_form')}>
      <input aria-label={t('chat.write')} value={body} onChange={e => setBody(e.target.value)} maxLength={2000} required dir="auto" />
      <button className="btn btn-primary" disabled={busy}>{t('tk.send')}</button></form>}
    {!closed && <div className="row">
      {status === 'bot' && <button className="btn btn-small" disabled={busy} onClick={human}>{t('chat.human')}</button>}
      <button className="btn btn-small btn-ghost" disabled={busy} onClick={close}>{t('chat.end')}</button></div>}
    {closed && (rated ? <Notice kind="ok">{t('chat.thanks')}</Notice> : <form className="subform" onSubmit={rate} aria-label={t('chat.rate')}><h3>{t('chat.rate')}</h3>
      <Field label={t('shop.rating')}><select value={rating} onChange={e => setRating(e.target.value)}>{['5', '4', '3', '2', '1'].map(r => <option key={r} value={r}>{'★'.repeat(Number(r))}</option>)}</select></Field>
      <Field label={t('chat.comment')}><input value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} dir="auto" /></Field>
      <button className="btn btn-small">{t('chat.rate')}</button></form>)}
    {closed && <button className="btn btn-small btn-ghost" onClick={forget}>{t('chat.new')}</button>}
  </section>;
}
