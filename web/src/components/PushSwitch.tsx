import { useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBox } from './ui';

const keyBytes = (b64u: string) => { const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); };
export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;

/**
 * "Notify me on this phone". Shown only when the browser can receive push and the server has push switched on.
 * The phone asks the person first (the browser's own question); refusing is respected and nothing is sent.
 */
export function PushSwitch() {
  const { t } = useI18n();
  const [server, setServer] = useState<{ enabled: boolean; publicKey: string | null } | null>(null);
  const [on, setOn] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [denied, setDenied] = useState(false);
  useEffect(() => {
    if (!pushSupported()) return;
    api<any>('GET', '/push/status').then(setServer).catch(() => setServer(null));
    navigator.serviceWorker.ready.then(r => r.pushManager.getSubscription()).then(s => setOn(!!s)).catch(() => {});
    setDenied(Notification.permission === 'denied');
  }, []);
  if (!pushSupported() || !server?.enabled || !server.publicKey) return null;
  const turnOn = async () => {
    setBusy(true); setErr(null);
    try {
      if ((await Notification.requestPermission()) !== 'granted') { setDenied(true); return; }
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(server.publicKey!) });
      const j = s.toJSON() as any; await api('POST', '/push/subscriptions', { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } }); setOn(true);
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const turnOff = async () => {
    setBusy(true); setErr(null);
    try { const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (s) { await api('POST', '/push/subscriptions/remove', { endpoint: s.endpoint }); await s.unsubscribe(); } setOn(false); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return <div className="push-switch">
    <button type="button" className="btn btn-small" aria-pressed={on} disabled={busy || (denied && !on)} onClick={on ? turnOff : turnOn}>{on ? '🔔 ' + t('push.on') : '🔕 ' + t('push.turn_on')}</button>
    {denied && !on && <p className="small muted">{t('push.denied')}</p>}
    <ErrorBox error={err} />
  </div>;
}
