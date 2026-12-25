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
}
export const DB = Symbol('DB');

export class PgDb implements Db {
  constructor(private readonly pool: Pool) {}
  static fromUrl(url: string) { return new PgDb(new Pool({ connectionString: url, types: typeParsers as any })); }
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
