import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

/**
 * A short sound and vibration when something new arrives (a new order for a merchant, a new job for a driver).
 * The sound is made by the browser itself (no file to download). Browsers only allow sound after the person has
 * touched the page once, so the switch below also "unlocks" it. The choice is kept on this device.
 */
let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  const C = (window as any).AudioContext ?? (window as any).webkitAudioContext;
  if (!C) return null;
  ctx ??= new C();
  if (ctx!.state === 'suspended') ctx!.resume().catch(() => {});
  return ctx;
}
export function chime() {
  const a = audio(); if (!a) return false;
  const t0 = a.currentTime;
  for (const [i, f] of [880, 660, 880].entries()) {
    const o = a.createOscillator(), g = a.createGain();
    o.frequency.value = f; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t0 + i * 0.18); g.gain.exponentialRampToValueAtTime(0.4, t0 + i * 0.18 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.18 + 0.16);
    o.connect(g); g.connect(a.destination); o.start(t0 + i * 0.18); o.stop(t0 + i * 0.18 + 0.17);
  }
  return true;
}

/** Rings when an id appears that was not there before. The first list loaded never rings (those were already there). */
export function useArrivalAlert(ids: string[] | null, storageKey: string) {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(storageKey) !== 'off'; } catch { return true; } });
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState(0);
  const sig = ids ? [...ids].sort().join(',') : null;
  useEffect(() => {
    if (sig === null) return;
    const list = sig ? sig.split(',') : [];
    if (seen.current === null) { seen.current = new Set(list); return; }
    const added = list.filter(i => !seen.current!.has(i));
    list.forEach(i => seen.current!.add(i));
    if (!added.length) return;
    setFresh(n => n + added.length);
    if (on) { chime(); try { navigator.vibrate?.([200, 100, 200]); } catch { /* not supported */ } }
  }, [sig, on]);
  const toggle = useCallback(() => {
    setOn(v => { const next = !v; try { localStorage.setItem(storageKey, next ? 'on' : 'off'); } catch { /* private mode */ } if (next) audio(); return next; });
  }, [storageKey]);
  return { on, toggle, fresh, clear: () => setFresh(0) };
}

export function SoundSwitch({ on, toggle }: { on: boolean; toggle: () => void }) {
  const { t } = useI18n();
  return <button type="button" className="btn btn-small btn-ghost" aria-pressed={on} onClick={toggle}>{on ? '🔔 ' + t('alert.sound_on') : '🔕 ' + t('alert.sound_off')}</button>;
}
