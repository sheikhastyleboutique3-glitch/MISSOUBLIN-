import { Pool } from 'pg';

export interface Result<T = any> { rows: T[]; rowCount: number }
export interface Queryable {
  query<T = any>(text: string, params?: unknown[]): Promise<Result<T>>;
}
export interface Db extends Queryable {
  exec(sql: string): Promise<void>;
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export const DB = Symbol('DB');

export class PgDb implements Db {
  constructor(private readonly pool: Pool) {}
  static fromUrl(url: string) { return new PgDb(new Pool({ connectionString: url })); }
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
  async close() { await this.pool.end(); }
}
