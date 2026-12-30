import { Cipher } from '../common/crypto';
import { Db } from './db';
import { FileStore } from '../modules/files/file-store';

export interface RotationReport {
  applied: boolean;
  columns: { table: string; column: string; rotated: number; already: number; unreadable: number }[];
  files: { rotated: number; already: number; unreadable: number };
  ok: boolean;
}

/**
 * Changes DATA_ENC_KEY: every encrypted value in the database and every stored file is re-encrypted from the old key to the new one.
 *
 * - Nothing is written unless EVERYTHING can be read: one unreadable value or file stops the whole change (the report says which kind).
 * - It can be run again after an interruption: a value or file that already opens with the new key is counted "already" and left alone.
 * - Database values change in ONE transaction; each file is replaced atomically (written beside, then renamed).
 * - Run it with the server STOPPED, after a backup, then start the server with the new key. Until then the server cannot read what was rotated.
 * Plain-text business data is untouched; only the encrypted columns (every text column whose name ends in _enc) and the files change.
 */
export async function rotateKey(db: Db, store: FileStore, oldSecret: string, newSecret: string, opts: { apply: boolean }): Promise<RotationReport> {
  if (oldSecret === newSecret) throw new Error('the new key must be different from the old one');
  const oldC = new Cipher(oldSecret), newC = new Cipher(newSecret);
  const state = (open: (c: Cipher) => unknown) => { try { open(oldC); return 'old' as const; } catch { /* not the old key */ } try { open(newC); return 'new' as const; } catch { return 'bad' as const; } };
  const cols = (await db.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns where table_schema='public' and column_name like '%\\_enc' and data_type='text' order by 1, 2`)).rows;

  const report: RotationReport = { applied: false, columns: [], files: { rotated: 0, already: 0, unreadable: 0 }, ok: true };
  type Change = { table: string; column: string; ctid: string; value: string };
  const changes: Change[] = [];
  for (const c of cols) {
    const r = { table: c.table_name, column: c.column_name, rotated: 0, already: 0, unreadable: 0 };
    const rows = (await db.query<{ ctid: string; v: string }>(`select ctid::text as ctid, "${c.column_name}" as v from "${c.table_name}" where "${c.column_name}" is not null`)).rows;
    for (const row of rows) {
      const s = state(k => k.decrypt(row.v));
      if (s === 'old') { r.rotated++; changes.push({ table: r.table, column: r.column, ctid: row.ctid, value: newC.encrypt(oldC.decrypt(row.v)) }); }
      else if (s === 'new') r.already++; else r.unreadable++;
    }
    report.columns.push(r);
  }
  const fileKeys: string[] = (await db.query<{ storage_key: string }>('select storage_key from files order by created_at')).rows.map(x => x.storage_key);
  const fileChanges: { key: string; data: Buffer }[] = [];
  for (const key of fileKeys) {
    let blob: Buffer; try { blob = await store.get(key); } catch { report.files.unreadable++; continue; }
    const s = state(k => k.decryptBytes(blob));
    if (s === 'old') { report.files.rotated++; fileChanges.push({ key, data: newC.encryptBytes(oldC.decryptBytes(blob)) }); }
    else if (s === 'new') report.files.already++; else report.files.unreadable++;
  }
  report.ok = report.columns.every(c => c.unreadable === 0) && report.files.unreadable === 0;
  if (!opts.apply || !report.ok) return report;

  // ONE update per row, with all its encrypted columns: an update gives the row a new physical address (ctid), so a second update by the old address would miss it.
  const perRow = new Map<string, { table: string; ctid: string; sets: Record<string, string> }>();
  for (const c of changes) { const k = `${c.table}|${c.ctid}`; const r = perRow.get(k) ?? { table: c.table, ctid: c.ctid, sets: {} }; r.sets[c.column] = c.value; perRow.set(k, r); }
  await db.tx(async q => {
    for (const r of perRow.values()) {
      const cols = Object.keys(r.sets);
      const res = await q.query(`update "${r.table}" set ${cols.map((c, i) => `"${c}" = $${i + 1}`).join(', ')} where ctid = $${cols.length + 1}::tid`, [...cols.map(c => r.sets[c]), r.ctid]);
      if (res.rowCount !== 1) throw new Error(`could not update a row of ${r.table}: nothing was changed`);      // never a silent half-rotation: the transaction is undone
    }
  });
  for (const f of fileChanges) await store.put(f.key, f.data);
  report.applied = true;
  return report;
}
