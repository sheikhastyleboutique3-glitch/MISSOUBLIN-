import { describe, it, expect } from 'vitest';
// @ts-ignore plain .mjs operations script
import { percentile, summarise } from '../../ops/load-test.mjs';

describe('load test arithmetic', () => {
  it('percentiles and error rates are computed as written', () => {
    const ms = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(ms, 50)).toBe(50); expect(percentile(ms, 95)).toBe(95); expect(percentile([], 95)).toBeNull(); expect(percentile([7], 95)).toBe(7);
    const s = summarise([{ path: '/a', ms: 10, ok: true }, { path: '/a', ms: 30, ok: false }, { path: '/b', ms: 20, ok: true }, { path: '/b', ms: 40, ok: true }], 2);
    expect(s.total).toMatchObject({ requests: 4, errors: 1, errorPct: 25, p50: 20, p95: 40, max: 40, perSecond: 2 });
    expect(s.paths['/a']).toMatchObject({ requests: 2, errors: 1, errorPct: 50 });
  });
});
