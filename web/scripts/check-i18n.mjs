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
const patterns = [/\bt\('([a-z0-9_.]+)'/g, /\b(?:label|title)="([a-z][a-z0-9_]*\.[a-z0-9_.]*[a-z0-9_])"/g, /\b(?:label|title|intro|empty|done|note|hint|l): '([a-z][a-z0-9_]*\.[a-z0-9_.]*[a-z0-9_])'/g];
for (const f of walk(new URL('../src', import.meta.url).pathname)) { const src = readFileSync(f, 'utf8'); for (const re of patterns) for (const m of src.matchAll(re)) if (!all.has(m[1])) { console.error(`unknown key in ${f}: ${m[1]}`); bad++; } }
// enum prefixes used by screens ('enum:ord.st.' or opts('ord.st.', [...])): every listed value must have a label
for (const f of walk(new URL('../src', import.meta.url).pathname)) { const src = readFileSync(f, 'utf8'); for (const m of src.matchAll(/\b(?:opts|enumOf)\('([a-z0-9_.]+\.)', ([A-Z_]+|\[[^\]]*\])\)/g)) {
  const list = m[2].startsWith('[') ? m[2] : (src.match(new RegExp(`const ${m[2]} = (\\[[^\\]]*\\])`)) ?? [])[1];
  if (!list) continue; for (const v of list.matchAll(/'([a-z0-9_]+)'/g)) if (!all.has(m[1] + v[1])) { console.error(`missing label ${m[1]}${v[1]} (${f})`); bad++; } } }
if (bad) { console.error(`${bad} problem(s)`); process.exit(1); }
console.log(`ui i18n OK: ${langs.length} languages x ${all.size} keys`);
