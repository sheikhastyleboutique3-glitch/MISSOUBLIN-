import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, PW, ENC } from './helpers';
import { Cipher } from '../src/common/crypto';
import { rotateKey } from '../src/db/rotate-key';

const NEW = 'a-brand-new-data-key-0123456789-abcdef-xyz';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake png body')]);
let t: Awaited<ReturnType<typeof setup>>; let ceo: string; let fileKeys: string[];
const oldC = new Cipher(ENC), newC = new Cipher(NEW);
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const col = async (table: string, c: string) => (await t.db.query(`select "${c}" as v from "${table}" where "${c}" is not null order by 1`)).rows.map((r: any) => r.v as string);
const opens = (c: Cipher, vs: string[]) => vs.every(v => { try { c.decrypt(v); return true; } catch { return false; } });
const fileOpens = async (c: Cipher) => { for (const k of fileKeys) { try { c.decryptBytes(await t.files.get(k)); } catch { return false; } } return true; };

beforeAll(async () => {
  t = await setup(); ceo = (await http().post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken;
  expect((await as(ceo).post('/v1/admin/hr/employees', { fullName: 'Worker One', hireDate: '2024-01-01', nationalId: '1234567890123', bankAccount: 'DZ00 0000 1111 2222' })).status).toBe(201);
  expect((await as(ceo).post('/v1/admin/hr/employees', { fullName: 'Worker Two', hireDate: '2024-01-01', nationalId: '9999999999999' })).status).toBe(201);
  const setupMfa = await as(ceo).post('/v1/me/mfa/setup'); expect(setupMfa.status).toBe(201);
  const uid = (await t.db.query(`select id from users where email='ceo@test.dz'`)).rows[0].id;
  await t.db.query(`insert into suppliers(company_id,name,bank_account_enc,created_by,status) select company_id,'Supplier A',$1,$2,'active' from users where id=$2`, [oldC.encrypt('SUPPLIER-IBAN-1'), uid]).catch(async () => {
    await t.db.query(`insert into suppliers(company_id,name,bank_account_enc,created_by) select company_id,'Supplier A',$1,$2 from users where id=$2`, [oldC.encrypt('SUPPLIER-IBAN-1'), uid]); });
  // two stored files, encrypted with the old key, through the real upload path
  const driver = await http().post('/v1/driver/register').send({ fullName: 'Driver R', phone: '0662000031', password: PW, vehicleType: 'car' });
  for (let i = 0; i < 2; i++) expect((await http().post(`/v1/files?${new URLSearchParams({ purpose: 'driver_document', entityId: driver.body.id, label: `Doc ${i}` })}`).set('Authorization', `Bearer ${ceo}`).set('Content-Type', 'application/octet-stream').send(PNG)).status).toBe(201);
  fileKeys = (await t.db.query('select storage_key from files')).rows.map((r: any) => r.storage_key);
});
afterAll(async () => { await t.app.close(); });

describe('changing DATA_ENC_KEY', () => {
  it('a check run reads everything with the old key and changes nothing', async () => {
    const before = [await col('employees', 'national_id_enc'), await col('mfa_factors', 'secret_enc')];
    const r = await rotateKey(t.db, t.files, ENC, NEW, { apply: false });
    expect(r.ok).toBe(true); expect(r.applied).toBe(false);
    const by = Object.fromEntries(r.columns.map(c => [`${c.table}.${c.column}`, c]));
    expect(by['employees.national_id_enc']).toMatchObject({ rotated: 2, already: 0, unreadable: 0 }); expect(by['employees.bank_account_enc']).toMatchObject({ rotated: 1 });
    expect(by['mfa_factors.secret_enc']).toMatchObject({ rotated: 1 }); expect(by['suppliers.bank_account_enc']).toMatchObject({ rotated: 1 });
    expect(r.files).toEqual({ rotated: 2, already: 0, unreadable: 0 });
    expect([await col('employees', 'national_id_enc'), await col('mfa_factors', 'secret_enc')]).toEqual(before);
  });
  it('refuses a new key equal to the old one', async () => { await expect(rotateKey(t.db, t.files, ENC, ENC, { apply: true })).rejects.toThrow(/different/); });
  it('stops everything when one value cannot be read: nothing at all is changed', async () => {
    await t.db.query(`update suppliers set bank_account_enc = 'v1.garbage.garbage.garbage'`);
    const filesBefore = new Map(t.files.files);
    const r = await rotateKey(t.db, t.files, ENC, NEW, { apply: true });
    expect(r.ok).toBe(false); expect(r.applied).toBe(false); expect(r.columns.find(c => c.table === 'suppliers')!.unreadable).toBe(1);
    expect(opens(oldC, await col('employees', 'national_id_enc'))).toBe(true); expect(opens(newC, await col('employees', 'national_id_enc'))).toBe(false);   // still the old key
    for (const [k, v] of filesBefore) expect(Buffer.compare(t.files.files.get(k)!, v)).toBe(0);
    await t.db.query(`update suppliers set bank_account_enc = $1`, [oldC.encrypt('SUPPLIER-IBAN-1')]);
  });
  it('a missing file also stops it', async () => {
    const k = fileKeys[0]; const blob = t.files.files.get(k)!; t.files.files.delete(k);
    try { const r = await rotateKey(t.db, t.files, ENC, NEW, { apply: true }); expect(r.ok).toBe(false); expect(r.files.unreadable).toBe(1); expect(opens(oldC, await col('employees', 'national_id_enc'))).toBe(true); }
    finally { t.files.files.set(k, blob); }
  });
  it('if a row changed meanwhile (server not stopped), the whole change is undone', async () => {
    // a database whose updates hit nothing, as when a row moved between reading and writing
    const moved = { ...t.db, query: t.db.query.bind(t.db), exec: t.db.exec.bind(t.db), execTx: t.db.execTx.bind(t.db), close: async () => {},
      tx: <T,>(fn: (q: any) => Promise<T>) => t.db.tx(q => fn({ query: async (sql: string, p?: unknown[]) => sql.startsWith('update') ? { rows: [], rowCount: 0 } : q.query(sql, p) })) } as any;
    await expect(rotateKey(moved, t.files, ENC, NEW, { apply: true })).rejects.toThrow(/nothing was changed/);
    expect(opens(oldC, await col('employees', 'national_id_enc'))).toBe(true); expect(await fileOpens(oldC)).toBe(true);
  });
  it('applies: every encrypted value and every file now opens with the new key only, with the same content', async () => {
    const r = await rotateKey(t.db, t.files, ENC, NEW, { apply: true }); expect(r).toMatchObject({ ok: true, applied: true });
    for (const [tb, c] of [['employees', 'national_id_enc'], ['employees', 'bank_account_enc'], ['mfa_factors', 'secret_enc'], ['suppliers', 'bank_account_enc']]) {
      const vs = await col(tb, c); expect(vs.length).toBeGreaterThan(0); expect(opens(newC, vs)).toBe(true); expect(opens(oldC, vs)).toBe(false);
    }
    expect(newC.decrypt((await col('employees', 'national_id_enc'))[0])).toMatch(/^(1234567890123|9999999999999)$/);
    expect(newC.decrypt((await col('suppliers', 'bank_account_enc'))[0])).toBe('SUPPLIER-IBAN-1');
    expect(await fileOpens(newC)).toBe(true); expect(await fileOpens(oldC)).toBe(false);
    expect(Buffer.compare(newC.decryptBytes(await t.files.get(fileKeys[0])), PNG)).toBe(0);
  });
  it('can be run again, and resumed after an interruption: finished items are left alone', async () => {
    const again = await rotateKey(t.db, t.files, ENC, NEW, { apply: true });
    expect(again.ok).toBe(true); expect(again.columns.every(c => c.rotated === 0)).toBe(true); expect(again.files).toEqual({ rotated: 0, already: 2, unreadable: 0 });
    // an interrupted run: one value and one file are still on the old key
    await t.db.query(`update suppliers set bank_account_enc = $1`, [oldC.encrypt('SUPPLIER-IBAN-1')]); t.files.files.set(fileKeys[0], oldC.encryptBytes(PNG));
    const resumed = await rotateKey(t.db, t.files, ENC, NEW, { apply: true });
    expect(resumed.columns.find(c => c.table === 'suppliers')).toMatchObject({ rotated: 1, already: 0 }); expect(resumed.files).toEqual({ rotated: 1, already: 1, unreadable: 0 });
    expect(await fileOpens(newC)).toBe(true); expect(opens(newC, await col('suppliers', 'bank_account_enc'))).toBe(true);
  });
  it('the application works with the new key: sign in and read an employee\'s masked ID', async () => {
    const t2 = await (async () => { const { Test } = await import('@nestjs/testing'); const { AppModule } = await import('../src/app.module'); const { configureApp } = await import('../src/setup'); const { SECRET } = await import('./helpers');
      const mod = await Test.createTestingModule({ imports: [AppModule.register(t.db, SECRET, NEW, { default: { limit: 1e5, windowMs: 6e4 }, auth: { limit: 1e5, windowMs: 6e4 } } as any, t.sms, undefined, t.files)] }).compile();
      const app = configureApp(mod.createNestApplication()); await app.init(); return app; })();
    try {
      const tok = (await request(t2.getHttpServer()).post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken;
      const list = await request(t2.getHttpServer()).get('/v1/admin/hr/employees').set('Authorization', `Bearer ${tok}`); expect(list.status).toBe(200);
      const id = list.body.find((e: any) => e.full_name === 'Worker One').id;
      const one = await request(t2.getHttpServer()).get(`/v1/admin/hr/employees/${id}`).set('Authorization', `Bearer ${tok}`); expect(one.status).toBe(200);
      expect(String(one.body.national_id)).toMatch(/\*+0123$|0123$/);
    } finally { await t2.close(); }
  });
});
