// Fails when a language misses a key, has an empty value, or when the code uses a key no dictionary defines.
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
const langs = ['dz', 'ar', 'fr', 'en'];
const d = Object.fromEntries(langs.map(l => [l, JSON.parse(readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url), 'utf8'))]));
let bad = 0;
const all = new Set(langs.flatMap(l => Object.keys(d[l])));
for (const k of all) for (const l of langs) if (!d[l][k] || !String(d[l][k]).trim()) { console.error(`missing ${l}: ${k}`); bad++; }
const walk = dir => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : []; });
// Static keys only: t('x.y'). Keys built at run time (t(`bi.m.${...}`)) are checked with has() and fall back to the server text.
for (const f of walk(new URL('../src', import.meta.url).pathname)) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([a-z0-9_.]+)'/g)) if (!all.has(m[1])) { console.error(`unknown key in ${f}: ${m[1]}`); bad++; }
if (bad) { console.error(`${bad} problem(s)`); process.exit(1); }
console.log(`ui i18n OK: ${langs.length} languages x ${all.size} keys`);
