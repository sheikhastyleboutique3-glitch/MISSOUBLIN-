import { describe, it, expect } from 'vitest';
import { DEFAULT_POOL, PgDb, poolConfig, poolFromEnv } from '../src/db/db';
import { MetricsController } from '../src/metrics.controller';

describe('database pool settings (gap 23)', () => {
  it('uses safe defaults: a request never waits forever for a connection, and no statement limit unless asked', () => {
    expect(poolFromEnv({})).toEqual({ max: 10, connectTimeoutMs: 10_000, idleTimeoutMs: 10_000, statementTimeoutMs: 0 });
    expect(poolFromEnv({ DB_POOL_MAX: '' })).toEqual(DEFAULT_POOL);
    const c = poolConfig('postgres://x@h/db', DEFAULT_POOL);
    expect(c).toMatchObject({ max: 10, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 10_000 }); expect(c).not.toHaveProperty('statement_timeout');
  });
  it('reads every value and passes it to the pool', () => {
    const s = poolFromEnv({ DB_POOL_MAX: '40', DB_CONNECT_TIMEOUT_MS: '2500', DB_IDLE_TIMEOUT_MS: '30000', DB_STATEMENT_TIMEOUT_MS: '15000' });
    expect(s).toEqual({ max: 40, connectTimeoutMs: 2500, idleTimeoutMs: 30_000, statementTimeoutMs: 15_000 });
    expect(poolConfig('postgres://x@h/db', s)).toMatchObject({ connectionString: 'postgres://x@h/db', max: 40, connectionTimeoutMillis: 2500, idleTimeoutMillis: 30_000, statement_timeout: 15_000 });
    const db = PgDb.fromUrl('postgres://nobody@127.0.0.1:1/none', s);   // a pool does not connect until used
    expect((db as any).pool.options).toMatchObject({ max: 40, connectionTimeoutMillis: 2500, idleTimeoutMillis: 30_000, statement_timeout: 15_000 });
    expect(db.poolStats()).toEqual({ total: 0, idle: 0, waiting: 0 });
  });
  it('command-line tools keep the library defaults', () => {
    const c = poolConfig('postgres://x@h/db');
    expect(c).not.toHaveProperty('max'); expect(c).not.toHaveProperty('connectionTimeoutMillis');
  });
  it.each([
    ['DB_POOL_MAX', '0'], ['DB_POOL_MAX', '501'], ['DB_POOL_MAX', '2.5'], ['DB_POOL_MAX', 'ten'],
    ['DB_CONNECT_TIMEOUT_MS', '50'], ['DB_IDLE_TIMEOUT_MS', '10'], ['DB_STATEMENT_TIMEOUT_MS', '-1'], ['DB_STATEMENT_TIMEOUT_MS', '3600001'],
  ])('a wrong %s (%s) stops the server at start-up', (name, v) => {
    expect(() => poolFromEnv({ [name]: v })).toThrow(new RegExp(`^${name} must be a whole number`));
  });
  it('the monitoring page shows the pool, and nothing about it for a database without a pool', async () => {
    process.env.METRICS_TOKEN = 'metrics-token-0123456789-abcdef';
    try {
      const page = async (db: any) => { let body = ''; await new MetricsController(db).metrics('Bearer metrics-token-0123456789-abcdef', { setHeader() {}, send(b: string) { body = b; } }); return body; };
      const fake = { query: async () => ({ rows: [{ n: 1 }], rowCount: 1 }) };
      const withPool = await page({ ...fake, poolStats: () => ({ total: 7, idle: 3, waiting: 2 }) });
      expect(withPool).toContain('msb_db_pool_connections 7'); expect(withPool).toContain('msb_db_pool_idle 3'); expect(withPool).toContain('msb_db_pool_waiting 2');
      expect(await page(fake)).not.toContain('msb_db_pool');
    } finally { delete process.env.METRICS_TOKEN; }
  });
});
