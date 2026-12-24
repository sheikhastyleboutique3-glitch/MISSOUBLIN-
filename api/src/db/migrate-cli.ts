import { PgDb } from './db';
import { migrate } from './migrate';
(async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const db = PgDb.fromUrl(url);
  console.log('applied:', await migrate(db));
  await db.close();
})().catch(e => { console.error(e.message); process.exit(1); });
