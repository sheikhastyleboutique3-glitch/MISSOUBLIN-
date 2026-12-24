import { PgDb } from './db';
import { migrate } from './migrate';
import { bootstrapCompany } from '../modules/identity/bootstrap';
(async () => {
  const e = process.env;
  if (!e.DATABASE_URL || !e.OWNER_EMAIL || !e.OWNER_PASSWORD) throw new Error('DATABASE_URL, OWNER_EMAIL, OWNER_PASSWORD are required');
  const db = PgDb.fromUrl(e.DATABASE_URL);
  await migrate(db);
  const r = await bootstrapCompany(db, { companyName: e.COMPANY_NAME ?? 'MISSOUBLIN', ownerEmail: e.OWNER_EMAIL, ownerName: e.OWNER_NAME ?? 'CEO', ownerPassword: e.OWNER_PASSWORD });
  console.log('bootstrapped company', r.companyId);
  await db.close();
})().catch(e => { console.error(e.message); process.exit(1); });
