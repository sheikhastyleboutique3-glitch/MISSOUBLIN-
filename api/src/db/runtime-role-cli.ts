import { PgDb } from './db';
import { migrate } from './migrate';
import { ensureRuntimeRole } from './runtime-role';
// Run with the OWNER connection (DATABASE_URL) after the first migration, and again whenever the password should change.
(async () => {
  const e = process.env;
  if (!e.DATABASE_URL || !e.APP_DB_PASSWORD) throw new Error('DATABASE_URL (the owner) and APP_DB_PASSWORD (the new password, 16+ characters) are required');
  const db = PgDb.fromUrl(e.DATABASE_URL);
  await migrate(db);                                       // the tables must exist before they can be granted
  const r = await ensureRuntimeRole(db, { role: e.APP_DB_USER ?? 'missoublin_app', password: e.APP_DB_PASSWORD });
  console.log(`${r.created ? 'created' : 'updated'} database role ${r.role}`);
  await db.close();
})().catch(e => { console.error(e.message); process.exit(1); });
