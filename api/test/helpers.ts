import 'reflect-metadata';
import { PGlite } from '@electric-sql/pglite';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { Db, Queryable } from '../src/db/db';
import { migrate } from '../src/db/migrate';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { MemorySms } from '../src/modules/messaging/sms.port';
import { MemoryFileStore } from '../src/modules/files/file-store';
import { bootstrapCompany } from '../src/modules/identity/bootstrap';

export class PGliteDb implements Db {
  constructor(readonly pg: PGlite) {}
  private wrap(c: { query: PGlite['query'] }): Queryable {
    return { query: async (t, p) => { const r: any = await c.query(t, p as any[]); return { rows: r.rows, rowCount: Math.max(r.rows.length, r.affectedRows ?? 0) }; } };
  }
  query<T = any>(t: string, p?: unknown[]) { return this.wrap(this.pg).query<T>(t, p); }
  async exec(sql: string) { await this.pg.exec(sql); }
  async execTx(fn: (s: import('../src/db/db').ScriptRunner) => Promise<void>) { await this.pg.transaction(async t => { await fn({ exec: async sql => { await t.exec(sql); }, query: async (x, p) => { const r: any = await t.query(x, p as any[]); return { rows: r.rows, rowCount: Math.max(r.rows.length, r.affectedRows ?? 0) }; } }); }); }
  tx<T>(fn: (q: Queryable) => Promise<T>) { return this.pg.transaction(t => fn(this.wrap(t as any))); }
  async close() { await this.pg.close(); }
}

export const SECRET = 'test-secret-test-secret-test-secret-123';
export const PW = 'correct-horse-battery';

export const ENC = 'test-enc-key-test-enc-key-test-enc-key-1';
const HIGH = { default: { limit: 100000, windowMs: 60000 }, auth: { limit: 100000, windowMs: 60000 } };
export async function setup(rates: any = HIGH, opts: { llm?: import('../src/modules/insights/llm.port').LanguageModel; push?: import('../src/modules/notifications/push.service').PushConfig } = {}) {
  const sms = new MemorySms(); const files = new MemoryFileStore();
  const db = new PGliteDb(new PGlite({ parsers: { 1082: (v: string) => v } }));
  await migrate(db);
  const boot = await bootstrapCompany(db, { companyName: 'Test Co', ownerEmail: 'ceo@test.dz', ownerName: 'CEO', ownerPassword: PW });
  const mod = await Test.createTestingModule({ imports: [AppModule.register(db, SECRET, ENC, rates, sms, undefined, files, opts.llm, opts.push ?? null)] }).compile();
  const app: INestApplication = configureApp(mod.createNestApplication());
  await app.init();
  return { db, app, boot, sms, files, get: <T>(c: new (...a: any[]) => T) => app.get(c) };
}

/** Inserts a user directly (test-only shortcut) and optionally gives a role at a scope. */
export async function seedUser(db: PGliteDb, boot: { companyId: string; roleIds: Record<string, string> }, email: string,
  role?: string, scope?: { type: 'company' | 'branch'; id?: string }) {
  const { hashPassword } = await import('../src/common/password');
  const u = (await db.query('insert into users(company_id,email,full_name,password_hash) values ($1,$2,$2,$3) returning id', [boot.companyId, email, await hashPassword(PW)])).rows[0];
  if (role) await db.query('insert into user_roles(user_id, role_id, scope_type, scope_id) values ($1,$2,$3,$4)', [u.id, boot.roleIds[role], scope?.type ?? 'company', scope?.id ?? null]);
  return u.id as string;
}

/**
 * "Today plus n days" the way the system itself reckons it: in the company's time zone (Algiers, UTC+1), not in UTC.
 * A test that used UTC failed every day between 23:00 and 24:00 UTC, when it is already tomorrow in Algiers.
 */
export const companyDay = (n = 0, tz = 'Africa/Algiers') => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86400000));
