import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Db } from './db';

/** Applies migrations/*.sql in filename order, each in one transaction, once. */
export async function migrate(db: Db, dir = join(__dirname, 'migrations')): Promise<string[]> {
  await db.exec('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).rows.map(r => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    await db.exec('begin');
    try {
      await db.exec(sql);
      await db.query('insert into schema_migrations(name) values ($1)', [f]);
      await db.exec('commit');
    } catch (e) { await db.exec('rollback').catch(() => undefined); throw new Error(`migration ${f} failed: ${(e as Error).message}`); }
    applied.push(f);
  }
  return applied;
}
