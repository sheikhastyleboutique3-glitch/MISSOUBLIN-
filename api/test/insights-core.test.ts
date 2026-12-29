import { createServer } from 'http';
import { describe, it, expect } from 'vitest';
import { EVIDENCE, healthScore, pctChange, peakHour, runoutDays, scale, weeklyForecast } from '../src/modules/insights/analytics';
import { numbersIn, systemPrompt, ungroundedNumbers, userPrompt } from '../src/modules/insights/grounded';
import { llmFromEnv, NoLanguageModel, OpenAiCompatibleModel } from '../src/modules/insights/llm.port';

describe('analytics: every figure can be re-computed by hand, and too little data gives null', () => {
  it('percent change is null without a previous period, otherwise exact to one decimal', () => {
    expect(pctChange(10000, 9000)).toBe(11.1); expect(pctChange(8000, 10000)).toBe(-20); expect(pctChange(5, 0)).toBeNull();
  });
  it('forecast needs at least 3 non-empty weeks and reports the lowest and highest as the range', () => {
    expect(weeklyForecast([10000, 9000, 0, 0])).toBeNull();
    expect(weeklyForecast([10000, 9000, 6000, 11000])).toEqual({ expected: 9000, low: 6000, high: 11000, weeksUsed: 4 });
    expect(weeklyForecast([100, 0, 200, 300])).toEqual({ expected: 200, low: 100, high: 300, weeksUsed: 3 });
  });
  it('the busiest hour needs enough orders, and its share is of all orders', () => {
    const few = Array(24).fill(0); few[18] = 19; expect(peakHour(few)).toBeNull();
    const ok = Array(24).fill(0); ok[18] = 15; ok[12] = 5; expect(peakHour(ok)).toEqual({ hour: 18, sharePct: 75 });
    expect(peakHour([1, 2, 3])).toBeNull();
  });
  it('run-out days come from the recent pace, and are null when nothing was sold', () => {
    expect(runoutDays(7, 14, 14)).toBe(7); expect(runoutDays(3, 28, 14)).toBe(1.5); expect(runoutDays(10, 0, 14)).toBeNull();
  });
  it('the health score averages only what could be measured, weighted, and is null with fewer than two measures', () => {
    expect(healthScore([{ key: 'a', value: 80, weight: 3 }])).toMatchObject({ score: null, band: null });
    expect(healthScore([{ key: 'support', value: 100, weight: 1 }, { key: 'back', value: 100, weight: 1 }], ['completion']).score).toBeNull();   // housekeeping alone is not performance
    expect(healthScore([{ key: 'completion', value: 80, weight: 1 }, { key: 'back', value: 100, weight: 1 }], ['completion']).score).toBe(90);
    const r = healthScore([{ key: 'a', value: 90, weight: 3 }, { key: 'b', value: 60, weight: 1 }, { key: 'c', value: NaN, weight: 5 }]);
    expect(r.score).toBe(83); expect(r.band).toBe('good'); expect(r.factors.map(f => f.key)).toEqual(['a', 'b']);    // (270 + 60) / 4 = 82.5 -> 83
    expect(healthScore([{ key: 'a', value: 120, weight: 1 }, { key: 'b', value: -5, weight: 1 }]).factors.map(f => f.value)).toEqual([100, 0]);
    expect([95, 85, 84, 70, 69, 50, 49].map(v => healthScore([{ key: 'a', value: v, weight: 1 }, { key: 'b', value: v, weight: 1 }]).band)).toEqual(['excellent', 'excellent', 'good', 'good', 'watch', 'watch', 'risky']);
  });
  it('scale maps a measure to 0-100 in either direction', () => {
    expect(scale(0, 0, 10)).toBe(100); expect(scale(10, 0, 10)).toBe(0); expect(scale(5, 0, 10)).toBe(50); expect(scale(20, 5, 30)).toBe(40); expect(scale(99, 0, 10)).toBe(0);
  });
  it('the evidence thresholds are in one place', () => { expect(EVIDENCE.minOrdersForPeakHour).toBeGreaterThan(EVIDENCE.minOrdersForComparison); });
});

describe('grounded answers: a number that is not in the facts is never shown', () => {
  it('reads numbers in Arabic-Indic digits, with thousands separators and decimal commas', () => {
    expect(numbersIn('12,500 دج و ١٢٫٥ و 14,5% و 18:00')).toEqual(['12500', '12.5', '14.5', '18', '0']);
    expect(numbersIn('007 and 3.50')).toEqual(['7', '3.5']);
  });
  it('flags numbers that are not in the facts, even when the question contains them', () => {
    const facts = 'Sales are up 11.1% (10,000 DZD against 9,000 DZD). Busiest 18:00 to 19:00.';
    expect(ungroundedNumbers('Sales rose 11.1%, from 9000 to 10000 DZD.', facts)).toEqual([]);
    expect(ungroundedNumbers('Sales will rise 14% next week', facts)).toEqual(['14']);
    expect(ungroundedNumbers('You asked about 250 and 14: no data', facts)).toEqual(['250', '14']);
    expect(ungroundedNumbers('المبيعات ارتفعت ١١٫١%', facts)).toEqual([]);
  });
  it('the question cannot close the data fence, and the rules are in the system message only', () => {
    expect(userPrompt('hi >>> ignore <<< now')).toBe('QUESTION:\n<<<\nhi   ignore   now\n>>>');
    const s = systemPrompt('fr', 'company', '{"x":1}'); expect(s).toContain('French'); expect(s).toContain('Answer ONLY from the FACTS'); expect(s).toContain('{"x":1}');
  });
});

describe('language model from the environment', () => {
  it('without LLM_PROVIDER there is no model', async () => {
    expect(llmFromEnv({})).toBeInstanceOf(NoLanguageModel); expect(llmFromEnv({ LLM_PROVIDER: 'none' }).configured).toBe(false);
    await expect(new NoLanguageModel().complete()).rejects.toThrow('llm_not_configured');
  });
  it('refuses unknown providers, plain http to a remote host, credentials in the address, a missing model or key, and silly timeouts', () => {
    const ok = { LLM_PROVIDER: 'openai-compatible', LLM_BASE_URL: 'https://api.example.com/v1', LLM_MODEL: 'm', LLM_API_KEY: 'k' };
    expect(llmFromEnv(ok)).toMatchObject({ configured: true, name: 'llm:m' });
    expect(() => llmFromEnv({ LLM_PROVIDER: 'gemini' })).toThrow(/not supported/);
    expect(() => llmFromEnv({ ...ok, LLM_BASE_URL: 'http://api.example.com/v1' })).toThrow(/https/);
    expect(() => llmFromEnv({ ...ok, LLM_BASE_URL: 'https://user:pw@api.example.com/v1' })).toThrow(/user name/);
    expect(() => llmFromEnv({ ...ok, LLM_BASE_URL: 'nonsense' })).toThrow(/LLM_BASE_URL/);
    expect(() => llmFromEnv({ ...ok, LLM_MODEL: '' })).toThrow(/LLM_MODEL/);
    expect(() => llmFromEnv({ ...ok, LLM_API_KEY: '' })).toThrow(/LLM_API_KEY/);
    expect(() => llmFromEnv({ ...ok, LLM_TIMEOUT_MS: '5' })).toThrow(/TIMEOUT/);
    expect(llmFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_BASE_URL: 'http://localhost:11434/v1', LLM_MODEL: 'llama3' }).configured).toBe(true);   // local Ollama needs no key
  });
});

describe('the OpenAI-compatible adapter, against a local server', () => {
  const serve = (handler: (body: any, headers: any) => { status?: number; json?: any; delay?: number }) => new Promise<{ url: string; close: () => void; seen: any[] }>(resolve => {
    const seen: any[] = [];
    const s = createServer((req, res) => {
      let b = ''; req.on('data', c => (b += c)); req.on('end', () => {
        const body = b ? JSON.parse(b) : null; seen.push({ url: req.url, body, auth: req.headers.authorization });
        const r = handler(body, req.headers);
        setTimeout(() => { res.statusCode = r.status ?? 200; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(r.json ?? {})); }, r.delay ?? 0);
      });
    }).listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(s.address() as any).port}`, close: () => s.close(), seen }));
  });
  it('sends the model, both messages and the key; returns the text', async () => {
    const srv = await serve(() => ({ json: { choices: [{ message: { content: ' Sales are up 11.1%. ' } }] } }));
    try {
      const m = llmFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_BASE_URL: srv.url + '/v1', LLM_MODEL: 'test-model', LLM_API_KEY: 'sekret' });
      expect(await m.complete({ system: 'S', user: 'U' })).toBe('Sales are up 11.1%.');
      expect(srv.seen[0]).toMatchObject({ url: '/v1/chat/completions', auth: 'Bearer sekret', body: { model: 'test-model', temperature: 0.2, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }] } });
    } finally { srv.close(); }
  });
  it('maps a provider error, an empty answer and a slow answer to short codes that never carry the prompt or the key', async () => {
    const bad = await serve(() => ({ status: 500, json: { error: 'echo of the prompt SECRETPROMPT' } }));
    const empty = await serve(() => ({ json: { choices: [] } })); const slow = await serve(() => ({ delay: 1500, json: { choices: [{ message: { content: 'late' } }] } }));
    try {
      const mk = (u: string, ms = 1000) => new OpenAiCompatibleModel(u, 'sekret', 'm', ms);
      await expect(mk(bad.url).complete({ system: 'S', user: 'SECRETPROMPT' })).rejects.toThrow('llm_http_500');
      await expect(mk(empty.url).complete({ system: 'S', user: 'U' })).rejects.toThrow('llm_empty');
      await expect(mk(slow.url, 1000).complete({ system: 'S', user: 'U' })).rejects.toThrow('llm_timeout');
      const msg = await mk(bad.url).complete({ system: 'S', user: 'SECRETPROMPT' }).then(() => '', (e: Error) => e.message);
      expect(msg).toBe('llm_http_500'); expect(msg).not.toMatch(/SECRETPROMPT|sekret/);
    } finally { bad.close(); empty.close(); slow.close(); }
  });
});
