import { Pool, types as pgTypes } from 'pg';

/** DATE columns come back as 'YYYY-MM-DD' strings, never JS Dates: a Date would shift by the server's time zone. */
const DATE_OID = 1082;
const typeParsers = { getTypeParser: ((oid: number, fmt?: any) => (oid === DATE_OID ? (v: string) => v : pgTypes.getTypeParser(oid, fmt))) as any };

export interface Result<T = any> { rows: T[]; rowCount: number }
export interface Queryable {
  query<T = any>(text: string, params?: unknown[]): Promise<Result<T>>;
}
export interface ScriptRunner { exec(sql: string): Promise<void>; query: Queryable['query'] }
export interface Db extends Queryable {
  exec(sql: string): Promise<void>;
  /** Runs steps on ONE connection inside one transaction (multi-statement SQL allowed). Used for migrations. */
  execTx(fn: (s: ScriptRunner) => Promise<void>): Promise<void>;
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Connections of a real PostgreSQL pool, for monitoring. Absent for in-memory test databases. */
  poolStats?(): PoolStats;
}
export interface PoolStats { total: number; idle: number; waiting: number }

/** Database connection pool limits (docs/operations.md § 7.5). Every value is checked at start-up; a wrong value stops the server. */
export interface PoolSettings { max: number; connectTimeoutMs: number; idleTimeoutMs: number; statementTimeoutMs: number }
export const DEFAULT_POOL: PoolSettings = { max: 10, connectTimeoutMs: 10_000, idleTimeoutMs: 10_000, statementTimeoutMs: 0 };
export function poolFromEnv(env: Record<string, string | undefined>): PoolSettings {
  const n = (name: string, def: number, min: number, max: number) => { const v = env[name]; if (v === undefined || v === '') return def;
    const x = Number(v); if (!Number.isInteger(x) || x < min || x > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`); return x; };
  return {
    max: n('DB_POOL_MAX', DEFAULT_POOL.max, 1, 500),                                        // connections this server may open
    connectTimeoutMs: n('DB_CONNECT_TIMEOUT_MS', DEFAULT_POOL.connectTimeoutMs, 100, 600_000), // a request waiting for a free connection fails after this
    idleTimeoutMs: n('DB_IDLE_TIMEOUT_MS', DEFAULT_POOL.idleTimeoutMs, 1000, 3_600_000),       // an unused connection is closed after this
    statementTimeoutMs: n('DB_STATEMENT_TIMEOUT_MS', DEFAULT_POOL.statementTimeoutMs, 0, 3_600_000), // 0 = no limit; PostgreSQL stops a longer statement
  };
}
export function poolConfig(url: string, s?: PoolSettings) {
  return { connectionString: url, types: typeParsers as any,
    ...(s ? { max: s.max, connectionTimeoutMillis: s.connectTimeoutMs, idleTimeoutMillis: s.idleTimeoutMs, ...(s.statementTimeoutMs > 0 ? { statement_timeout: s.statementTimeoutMs } : {}) } : {}) };
}
export const DB = Symbol('DB');

export class PgDb implements Db {
  constructor(private readonly pool: Pool) {}
  /** Without settings (command-line tools) the pg library defaults apply. */
  static fromUrl(url: string, s?: PoolSettings) { return new PgDb(new Pool(poolConfig(url, s))); }
  poolStats(): PoolStats { return { total: this.pool.totalCount, idle: this.pool.idleCount, waiting: this.pool.waitingCount }; }
  async query<T>(text: string, params?: unknown[]): Promise<Result<T>> {
    const r = await this.pool.query(text, params as any[]);
    return { rows: r.rows, rowCount: r.rowCount ?? 0 };
  }
  async exec(sql: string) { await this.pool.query(sql); }
  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const q: Queryable = {
        query: async (text, params) => {
          const r = await c.query(text, params as any[]);
          return { rows: r.rows, rowCount: r.rowCount ?? 0 };
        },
      };
      const out = await fn(q);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { c.release(); }
  }
  async execTx(fn: (s: ScriptRunner) => Promise<void>): Promise<void> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await fn({ exec: async sql => { await c.query(sql); }, query: async (text, params) => { const r = await c.query(text, params as any[]); return { rows: r.rows, rowCount: r.rowCount ?? 0 }; } });
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
  }
  async close() { await this.pool.end(); }
}
