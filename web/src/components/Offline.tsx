import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';

/** Registers the service worker that lets the installed app open without a connection. Only in a real browser over https (or localhost). */
export function registerOfflineShell() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* the app works without it */ }); });
}

/** A quiet line while the phone has no connection: nothing can be sent until it comes back. */
export function OfflineNotice() {
  const { t } = useI18n(); const [off, setOff] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => { const on = () => setOff(false), down = () => setOff(true); window.addEventListener('online', on); window.addEventListener('offline', down); return () => { window.removeEventListener('online', on); window.removeEventListener('offline', down); }; }, []);
  return off ? <p className="offline" role="status">{t('offline.notice')}</p> : null;
}
