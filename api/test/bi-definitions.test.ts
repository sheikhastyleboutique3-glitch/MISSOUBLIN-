import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';

// Gap 27: every dashboard metric explains itself in all four languages, and the translations follow the API's own definition.
const src = readFileSync(join(__dirname, '../src/modules/bi/bi.service.ts'), 'utf8');
const api = Object.fromEntries([...src.matchAll(/m\('([a-z_]+)', '[^']*', [^\n]*?, '(?:count|DZD|percent|minutes|points)', '((?:[^'\\]|\\.)*)'\)/g)].map(x => [x[1], x[2].replace(/\\'/g, "'")]));
const ui = (l: string) => JSON.parse(readFileSync(join(__dirname, `../../web/src/i18n/${l}.json`), 'utf8'));

describe('dashboard definitions in four languages', () => {
  it('every metric has a definition in dz, ar, fr and en', () => {
    expect(Object.keys(api).length).toBeGreaterThan(35);
    for (const l of ['dz', 'ar', 'fr', 'en']) { const d = ui(l); expect(Object.keys(api).filter(k => !d[`bi.d.${k}`]), l).toEqual([]); }
  });
  it('the English text is exactly the API\'s definition, so a changed definition fails until the translations are updated', () => {
    const en = ui('en'); expect(Object.keys(api).filter(k => en[`bi.d.${k}`] !== api[k])).toEqual([]);
  });
});
