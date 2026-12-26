import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { setup, PW } from './helpers';

// Runs ops/pilot-seed.mjs against a real listening server, through the public API only.
let t: Awaited<ReturnType<typeof setup>>; let seed: () => Promise<{ created: string[]; existing: string[] }>;
const printed: string[] = [];

beforeAll(async () => {
  t = await setup();
  await t.app.listen(0, '127.0.0.1');
  const port = (t.app.getHttpServer().address() as any).port;
  Object.assign(process.env, { API_URL: `http://127.0.0.1:${port}`, OWNER_EMAIL: 'ceo@test.dz', OWNER_PASSWORD: PW, PILOT_WILAYA: 'Alger', PILOT_COMMUNE: 'Hydra' });
  vi.spyOn(process.stdout, 'write').mockImplementation((s: any) => { printed.push(String(s)); return true; });
  // @ts-ignore plain .mjs operations script
  seed = (await import('../../ops/pilot-seed.mjs')).seed;
});
afterAll(async () => { vi.restoreAllMocks(); await t.app.close(); });

describe('pilot seed script', () => {
  it('creates the labelled category, two approved merchants with a branch and products, and two approved drivers', async () => {
    const r = await seed();
    expect(r.created).toHaveLength(5); expect(r.existing).toEqual([]);
    const ms = (await t.db.query(`select m.id, m.status, m.commission_rate, m.name from merchants m order by m.name`)).rows;
    expect(ms.map((m: any) => m.status)).toEqual(['approved', 'approved']);
    expect(ms.every((m: any) => m.name.startsWith('PILOT'))).toBe(true);
    expect(ms.every((m: any) => m.commission_rate === null)).toBe(true);           // commission is never guessed
    expect((await t.db.query(`select count(*)::int n from merchant_branches where wilaya='Alger' and commune='Hydra'`)).rows[0].n).toBe(2);
    expect((await t.db.query(`select count(*)::int n from products`)).rows[0].n).toBe(5);
    expect((await t.db.query(`select count(*)::int n from drivers where status='approved'`)).rows[0].n).toBe(2);
    expect((await t.db.query(`select count(*)::int n from users where user_type='customer'`)).rows[0].n).toBe(0);   // testers register themselves
    // Fees and tax were not touched: no setting was changed by the seed.
    expect((await t.db.query(`select count(*)::int n from audit_events where action like 'setting%'`)).rows[0].n).toBe(0);
  });

  it('prints each generated password once, and the merchant and driver can sign in with it', async () => {
    const text = printed.join('');
    const m = /pilot-merchant1@missoublin\.invalid {2}password: (\S+)/.exec(text)!; const d = /0550000201 {2}password: (\S+)/.exec(text)!;
    expect(m[1].length).toBeGreaterThanOrEqual(12); expect(m[1]).not.toBe(d[1]);
    for (const [id, pw] of [['pilot-merchant1@missoublin.invalid', m[1]], ['0550000201', d[1]]])
      expect((await request(t.app.getHttpServer()).post('/v1/auth/login').send({ identifier: id, password: pw })).body.accessToken).toBeTruthy();
  });

  it('is safe to run twice: nothing is duplicated and no password is changed', async () => {
    const before = (await t.db.query('select id, password_hash from users order by id')).rows;
    const r = await seed();
    expect(r.created).toEqual([]); expect(r.existing).toHaveLength(5);
    expect((await t.db.query('select id, password_hash from users order by id')).rows).toEqual(before);
    expect((await t.db.query(`select count(*)::int n from products`)).rows[0].n).toBe(5);
  });

  it('every pilot action is in the audit trail under the owner account', async () => {
    const acts = (await t.db.query(`select a.action from audit_events a join users u on u.id=a.actor_id where u.email='ceo@test.dz'`)).rows.map((r: any) => r.action);
    expect(acts.filter((a: string) => a === 'merchant.approved')).toHaveLength(2);
    expect(acts.filter((a: string) => a === 'driver.approved')).toHaveLength(2);
  });
});

describe('pilot seed under the sign-in rate limit', () => {
  it('waits when the server says "too many requests" and still finishes', async () => {
    const t2 = await setup({ default: { limit: 100000, windowMs: 60000 }, auth: { limit: 3, windowMs: 1000 } });
    await t2.app.listen(0, '127.0.0.1');
    const saved = process.env.API_URL; process.env.API_URL = `http://127.0.0.1:${(t2.app.getHttpServer().address() as any).port}`;
    const waits: string[] = []; const spy = vi.spyOn(process.stderr, 'write').mockImplementation((s: any) => { waits.push(String(s)); return true; });
    try {
      vi.resetModules();
      // @ts-ignore plain .mjs operations script
      const r = await (await import('../../ops/pilot-seed.mjs')).seed();
      expect(r.created).toHaveLength(5);
      expect(waits.some(w => w.includes('rate limited'))).toBe(true);
    } finally { spy.mockRestore(); process.env.API_URL = saved; await t2.app.close(); }
  }, 60000);
});
