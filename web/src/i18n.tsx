import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import dz from './i18n/dz.json';
import ar from './i18n/ar.json';
import fr from './i18n/fr.json';
import en from './i18n/en.json';
import { session } from './api';

export const LANGUAGES = ['dz', 'ar', 'fr', 'en'] as const;
export type Lang = (typeof LANGUAGES)[number];
const DICTS: Record<Lang, Record<string, string>> = { dz, ar, fr, en };
/** Number and date formats per language. Darija uses Arabic script with Latin digits, as is usual in Algeria. */
export const LOCALE: Record<Lang, string> = { dz: 'ar-DZ-u-nu-latn', ar: 'ar-DZ-u-nu-latn', fr: 'fr-DZ', en: 'en-GB' };
const LANG_KEY = 'msb.lang';

interface I18n { lang: Lang; dir: 'rtl' | 'ltr'; setLang: (l: Lang) => void; t: (key: string, params?: Record<string, string | number>) => string; has: (key: string) => boolean }
const Ctx = createContext<I18n | null>(null);

export function isLang(v: unknown): v is Lang { return typeof v === 'string' && (LANGUAGES as readonly string[]).includes(v); }

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => { const s = localStorage.getItem(LANG_KEY); return isLang(s) ? s : 'dz'; });
  const dir = lang === 'fr' || lang === 'en' ? 'ltr' : 'rtl';
  useEffect(() => {
    document.documentElement.lang = lang === 'dz' ? 'ar-DZ' : lang;
    document.documentElement.dir = dir;
    session.setLanguage(lang);
  }, [lang, dir]);
  const setLang = useCallback((l: Lang) => { localStorage.setItem(LANG_KEY, l); setLangState(l); }, []);
  const t = useCallback((key: string, params: Record<string, string | number> = {}) => {
    const raw = DICTS[lang][key] ?? DICTS.en[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? `{${k}}`));
  }, [lang]);
  const has = useCallback((key: string) => key in DICTS[lang], [lang]);
  const value = useMemo(() => ({ lang, dir, setLang, t, has }), [lang, dir, setLang, t, has]) as I18n;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() { const c = useContext(Ctx); if (!c) throw new Error('I18nProvider missing'); return c; }
