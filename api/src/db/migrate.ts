import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Db } from './db';

const LOCK_KEY = 727274; // arbitrary constant: every instance that migrates takes the same lock

/**
 * Applies migrations/*.sql in filename order, each in its own transaction on ONE connection, once.
 * A transaction-level advisory lock makes two instances starting at the same time take turns: the second finds the migration already recorded and skips it,
 * instead of failing halfway or running it twice. A failing migration rolls back completely and stops the start-up.
 */
export async function migrate(db: Db, dir = join(__dirname, 'migrations')): Promise<string[]> {
  await db.exec('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, f), 'utf8');
    try {
      await db.execTx(async s => {
        await s.query('select pg_advisory_xact_lock($1)', [LOCK_KEY]);
        if ((await s.query('select 1 from schema_migrations where name = $1', [f])).rowCount) return; // someone else applied it while we waited
        await s.exec(sql);
        await s.query('insert into schema_migrations(name) values ($1)', [f]);
        applied.push(f);
      });
    } catch (e) { throw new Error(`migration ${f} failed: ${(e as Error).message}`); }
  }
  return applied;
}
