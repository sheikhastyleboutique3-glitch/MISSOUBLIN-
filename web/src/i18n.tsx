import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { session } from './api';

export const LANGUAGES = ['dz', 'ar', 'fr', 'en'] as const;
export type Lang = (typeof LANGUAGES)[number];
type Dict = Record<string, string>;
/** Each language is its own file, downloaded only when it is used (a phone gets one language, not four). A test fails if a key is
 *  missing in any language, so there is no fallback language to download as well. */
let LOADERS: Record<string, () => Promise<{ default: Dict }>> = import.meta.glob<{ default: Dict }>('./i18n/*.json');
let DICTS: Partial<Record<Lang, Dict>> = {};
/** Tests only: start with nothing loaded, optionally with other loaders (for example one that fails like a lost connection). */
export function resetLanguagesForTests(loaders?: Record<string, () => Promise<{ default: Dict }>>) { DICTS = {}; LOADERS = loaders ?? import.meta.glob<{ default: Dict }>('./i18n/*.json'); }
export async function loadLanguage(l: Lang): Promise<Dict> {
  const have = DICTS[l]; if (have) return have;
  const load = LOADERS[`./i18n/${l}.json`]; if (!load) throw new Error(`no dictionary for ${l}`);
  return (DICTS[l] = (await load()).default);
}
/** For tests and for screens that must not wait: fills every language now. */
export async function loadAllLanguages() { await Promise.all(LANGUAGES.map(loadLanguage)); }
/** Number and date formats per language. Darija uses Arabic script with Latin digits, as is usual in Algeria. */
export const LOCALE: Record<Lang, string> = { dz: 'ar-DZ-u-nu-latn', ar: 'ar-DZ-u-nu-latn', fr: 'fr-DZ', en: 'en-GB' };
const LANG_KEY = 'msb.lang';

interface I18n { lang: Lang; dir: 'rtl' | 'ltr'; setLang: (l: Lang) => void; t: (key: string, params?: Record<string, string | number>) => string; has: (key: string) => boolean }
const Ctx = createContext<I18n | null>(null);

export function isLang(v: unknown): v is Lang { return typeof v === 'string' && (LANGUAGES as readonly string[]).includes(v); }

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => { const s = localStorage.getItem(LANG_KEY); return isLang(s) ? s : 'dz'; });
  const [dict, setDict] = useState<Dict | null>(() => DICTS[lang] ?? null);
  const [failed, setFailed] = useState(false);
  const dir = lang === 'fr' || lang === 'en' ? 'ltr' : 'rtl';
  useEffect(() => {
    let live = true;
    if (!DICTS[lang]) loadLanguage(lang).then(d => { if (live) { setDict(d); setFailed(false); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [lang]);
  useEffect(() => {
    document.documentElement.lang = lang === 'dz' ? 'ar-DZ' : lang;
    document.documentElement.dir = dir;
    session.setLanguage(lang);
  }, [lang, dir]);
  // The screen changes language only once the new words are here; without a connection it stays in the language it has.
  const setLang = useCallback((l: Lang) => {
    loadLanguage(l).then(d => { localStorage.setItem(LANG_KEY, l); setDict(d); setLangState(l); }).catch(() => undefined);
  }, []);
  const t = useCallback((key: string, params: Record<string, string | number> = {}) => {
    const raw = dict?.[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? `{${k}}`));
  }, [dict]);
  const has = useCallback((key: string) => !!dict && key in dict, [dict]);
  const value = useMemo(() => ({ lang, dir, setLang, t, has }), [lang, dir, setLang, t, has]) as I18n;
  if (!dict) return failed ? <p role="alert" style={{ padding: '1rem' }}>MISSOUBLIN · لا يوجد اتصال · Pas de connexion · No connection</p> : null;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() { const c = useContext(Ctx); if (!c) throw new Error('I18nProvider missing'); return c; }
