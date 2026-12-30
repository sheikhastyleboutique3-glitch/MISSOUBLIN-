import { PgDb } from './db';
import { DiskFileStore } from '../modules/files/file-store';
import { assertStrongSecret } from '../common/secrets';
import { rotateKey } from './rotate-key';
// Stop the server and take a backup first. Without --apply it only checks that everything can be read, and changes nothing.
(async () => {
  const e = process.env; const apply = process.argv.includes('--apply');
  if (!e.DATABASE_URL) throw new Error('DATABASE_URL is required (the owner connection)');
  const oldKey = assertStrongSecret('OLD_DATA_ENC_KEY', e.OLD_DATA_ENC_KEY), newKey = assertStrongSecret('NEW_DATA_ENC_KEY', e.NEW_DATA_ENC_KEY);
  const db = PgDb.fromUrl(e.DATABASE_URL);
  try {
    const r = await rotateKey(db, new DiskFileStore(e.FILES_DIR ?? './data/files'), oldKey, newKey, { apply });
    for (const c of r.columns) console.log(`${c.table}.${c.column}: ${c.rotated} to rotate, ${c.already} already new, ${c.unreadable} unreadable`);
    console.log(`files: ${r.files.rotated} to rotate, ${r.files.already} already new, ${r.files.unreadable} unreadable`);
    if (!r.ok) throw new Error('some values or files cannot be read with the old key: NOTHING was changed. Check OLD_DATA_ENC_KEY and FILES_DIR.');
    console.log(r.applied ? 'DONE. Now set DATA_ENC_KEY to the new key and start the server.' : 'Check passed. Run again with --apply to change the key.');
  } finally { await db.close(); }
})().catch(e => { console.error(e.message); process.exit(1); });
