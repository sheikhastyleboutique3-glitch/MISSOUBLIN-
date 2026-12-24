// Fails when any language is missing keys, has extra keys, empty values, or different {placeholders}.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n', 'locales');
const REQUIRED = ['dz', 'ar', 'fr', 'en'];
const files = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.replace('.json', ''));
const problems = [];
for (const l of REQUIRED) if (!files.includes(l)) problems.push(`missing locale file: ${l}`);
const data = Object.fromEntries(REQUIRED.filter(l => files.includes(l)).map(l => [l, JSON.parse(readFileSync(join(dir, l + '.json'), 'utf8'))]));
const ph = s => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
const base = data.en ?? {};
for (const [l, d] of Object.entries(data)) {
  for (const k of Object.keys(base)) {
    if (!(k in d)) problems.push(`${l}: missing key ${k}`);
    else if (typeof d[k] !== 'string' || !d[k].trim()) problems.push(`${l}: empty value ${k}`);
    else if (ph(d[k]) !== ph(base[k])) problems.push(`${l}: placeholder mismatch ${k}`);
  }
  for (const k of Object.keys(d)) if (!(k in base)) problems.push(`${l}: extra key ${k}`);
}
// Every error code used in the source must have an `error.<code>` message (in all languages via the parity check above).
import { readdirSync as rd, statSync } from 'node:fs';
const srcDir = join(dir, '..', '..');
const walk = d => rd(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
const used = new Set();
for (const f of walk(srcDir)) for (const line of readFileSync(f, 'utf8').split('\n')) {
  if (/^\s*(\/\/|\*)/.test(line)) continue;
  // error codes are thrown inside an exception: `new SomethingException({ code: 'x_y' })`, possibly with a ternary
  if (/\bcode:/.test(line) && /(Exception|PermissionDenied)\(/.test(line)) for (const m of line.slice(line.indexOf('code:')).matchAll(/'([a-z]+(?:_[a-z0-9]+)+)'/g)) used.add(m[1]);
  if (f.endsWith('rules.engine.ts')) for (const m of line.matchAll(/return [^;]*?'([a-z]+(?:_[a-z0-9]+)+)'/g)) used.add(m[1]); // validateRuleDef returns codes that the service throws
}
for (const c of used) if (!(`error.${c}` in base)) problems.push(`error code without translation: ${c}`);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`i18n OK: ${REQUIRED.length} languages x ${Object.keys(base).length} keys`);
