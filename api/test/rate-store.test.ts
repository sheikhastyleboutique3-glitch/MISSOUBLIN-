import request from 'supertest';
import { describe, it, expect, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import { setup, SECRET, ENC } from './helpers';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { MemoryRateStore, PgRateStore, rateStoreFromEnv, RATE_STORE, ratesFromEnv, DEFAULT_RATES } from '../src/common/rate-limit';

const RATES = { default: { limit: 1e5, windowMs: 60_000 }, auth: { limit: 3, windowMs: 60_000 } };
const tries = (app: any) => request(app.getHttpServer()).post('/v1/auth/login').send({ identifier: 'nobody@x.dz', password: 'wrong-password-1' });
afterEach(() => { delete process.env.RATE_LIMIT_STORE; });

describe('shared rate limits (gap 17)', () => {
  it('chooses the store from RATE_LIMIT_STORE and refuses unknown values', async () => {
    const t = await setup(); try {
      expect(rateStoreFromEnv({}, t.db)).toBeInstanceOf(MemoryRateStore); expect(rateStoreFromEnv({ RATE_LIMIT_STORE: 'postgres' }, t.db)).toBeInstanceOf(PgRateStore);
      expect(() => rateStoreFromEnv({ RATE_LIMIT_STORE: 'redis' }, t.db)).toThrow(/not supported/);
    } finally { await t.app.close(); }
  });
  it('the PostgreSQL store counts atomically, and starts a new window when the old one ended', async () => {
    const t = await setup(); try {
      const s = new PgRateStore(t.db);
      const r = await Promise.all(Array.from({ length: 10 }, () => s.hit('k1', 60_000)));
      expect(r.map(x => x.count).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); expect(r[0].resetMs).toBeGreaterThan(50_000);
      await t.db.query(`update rate_hits set reset_at = now() - interval '1 second' where key='k1'`);
      expect((await s.hit('k1', 60_000)).count).toBe(1);
    } finally { await t.app.close(); }
  });
  it('two API servers on one database share the count: the 4th sign-in attempt is refused whichever server gets it', async () => {
    process.env.RATE_LIMIT_STORE = 'postgres';
    const t = await setup(RATES);                     // server A
    const mod = await Test.createTestingModule({ imports: [AppModule.register(t.db, SECRET, ENC, RATES as any, t.sms, undefined, t.files)] }).compile();
    const b = configureApp(mod.createNestApplication()); await b.init();   // server B, same database
    try {
      const codes = [(await tries(t.app)).status, (await tries(b)).status, (await tries(t.app)).status, (await tries(b)).status, (await tries(t.app)).status];
      expect(codes).toEqual([401, 401, 401, 429, 429]);
      expect(Number((await tries(b)).headers['retry-after'])).toBeGreaterThan(0);
    } finally { await b.close(); await t.app.close(); }
  });
  it('with memory (the default) each server counts alone — the reason to switch when there are several', async () => {
    const t = await setup(RATES); try {
      for (let i = 0; i < 3; i++) expect((await tries(t.app)).status).toBe(401);
      expect((await tries(t.app)).status).toBe(429);
      expect(t.app.get(RATE_STORE)).toBeInstanceOf(MemoryRateStore);
    } finally { await t.app.close(); }
  });
  it('if the shared store fails, requests are allowed rather than everyone being locked out', async () => {
    process.env.RATE_LIMIT_STORE = 'postgres';
    const t = await setup(RATES); try {
      await t.db.exec('drop table rate_hits');
      for (let i = 0; i < 5; i++) expect((await tries(t.app)).status).toBe(401);
    } finally { await t.app.close(); }
  });
  it('limits can be set per server, within bounds', () => {
    expect(ratesFromEnv({})).toEqual(DEFAULT_RATES);
    expect(ratesFromEnv({ RATE_LIMIT_PER_MINUTE: '600', RATE_LIMIT_AUTH_PER_MINUTE: '20' })).toEqual({ default: { limit: 600, windowMs: 60000 }, auth: { limit: 20, windowMs: 60000 } });
    for (const bad of ['0', '-5', '1.5', 'many', '99999999']) expect(() => ratesFromEnv({ RATE_LIMIT_PER_MINUTE: bad })).toThrow(/whole number/);
    expect(() => ratesFromEnv({ RATE_LIMIT_AUTH_PER_MINUTE: '5000' })).toThrow(/1000/);
  });
});
