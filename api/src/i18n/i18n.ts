import { readFileSync } from 'fs';
import { join } from 'path';

export const LOCALES = ['dz', 'ar', 'fr', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
const dict: Record<Locale, Record<string, string>> = {} as any;
for (const l of LOCALES) dict[l] = JSON.parse(readFileSync(join(__dirname, 'locales', `${l}.json`), 'utf8'));

export function t(key: string, lang: string, params: Record<string, string | number> = {}): string {
  const l = (LOCALES as readonly string[]).includes(lang) ? (lang as Locale) : 'en';
  const raw = dict[l][key] ?? dict.en[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? `{${k}}`));
}
export const hasKey = (key: string) => key in dict.en;

/** Picks a locale from an Accept-Language header; "dz" is matched literally, "ar-DZ" is treated as Arabic. */
export function fromAcceptLanguage(h?: string): Locale {
  for (const part of (h ?? '').split(',')) {
    const tag = part.split(';')[0].trim().toLowerCase().split('-')[0];
    if ((LOCALES as readonly string[]).includes(tag)) return tag as Locale;
  }
  return 'dz';
}
