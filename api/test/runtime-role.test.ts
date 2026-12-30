import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, PW } from './helpers';
import { ensureRuntimeRole } from '../src/db/runtime-role';

// The whole application runs as a restricted database role: it can do its work, and it cannot take apart the protections.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const sql = (q: string) => t.db.query(q);
beforeAll(async () => {
  t = await setup();
  await ensureRuntimeRole(t.db, { role: 'missoublin_app', password: 'a-long-runtime-password-1' });
  await t.db.exec('set role missoublin_app');             // from now on every statement of the server runs as the restricted role
});
afterAll(async () => { await t.db.exec('reset role'); await t.app.close(); });

describe('restricted runtime role', () => {
  it('rejects bad names and short passwords, and is safe to run again', async () => {
    await t.db.exec('reset role');
    await expect(ensureRuntimeRole(t.db, { role: 'Robert; drop', password: 'a-long-runtime-password-1' })).rejects.toThrow(/role name/);
    await expect(ensureRuntimeRole(t.db, { role: 'missoublin_app', password: 'short' })).rejects.toThrow(/16 characters/);
    expect(await ensureRuntimeRole(t.db, { role: 'missoublin_app', password: 'another-long-password-2' })).toEqual({ role: 'missoublin_app', created: false });
    await t.db.exec('set role missoublin_app');
  });
  it('is not a superuser, does not own the tables, and cannot bypass row rules', async () => {
    const r = (await sql(`select rolsuper, rolcreaterole, rolcreatedb, rolbypassrls from pg_roles where rolname='missoublin_app'`)).rows[0];
    expect(r).toEqual({ rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false });
    expect((await sql(`select count(*)::int n from pg_tables where schemaname='public' and tableowner='missoublin_app'`)).rows[0].n).toBe(0);
  });
  it('the application still does its work: sign in, create, read, write', async () => {
    const tok = (await http().post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken; expect(tok).toBeTruthy();
    const b = await as(tok).post('/v1/branches', { code: 'RT1', name: 'Role test' }); expect(b.status).toBe(201);
    expect((await as(tok).get('/v1/branches')).body.some((x: any) => x.code === 'RT1')).toBe(true);
    expect((await as(tok).post('/v1/admin/categories', { code: 'rt', names: { dz: 'a', ar: 'a', fr: 'a', en: 'a' } })).status).toBe(201);   // sequences and defaults work
  });
  it('cannot drop or disable the triggers that keep records append-only', async () => {
    await expect(sql('drop trigger audit_events_immutable on audit_events')).rejects.toThrow(/must be owner|permission denied|does not exist/);
    const trg = (await sql(`select tgname, tgrelid::regclass::text as t from pg_trigger where not tgisinternal and tgname like '%immutable%' limit 1`)).rows[0];
    await expect(sql(`alter table ${trg.t} disable trigger ${trg.tgname}`)).rejects.toThrow(/must be owner|permission denied/);
    await expect(sql(`alter table ${trg.t} disable trigger all`)).rejects.toThrow(/must be owner|permission denied/);
    await expect(sql('drop function forbid_change() cascade')).rejects.toThrow(/must be owner|permission denied/);
  });
  it('cannot truncate, create, alter or drop tables, and cannot add itself privileges', async () => {
    await expect(sql('truncate audit_events')).rejects.toThrow(/permission denied/);
    await expect(sql('truncate journal_entries cascade')).rejects.toThrow(/permission denied/);
    await expect(sql('create table sneaky(x int)')).rejects.toThrow(/permission denied/);
    await expect(sql('alter table users add column sneaky int')).rejects.toThrow(/must be owner/);
    await expect(sql('drop table audit_events cascade')).rejects.toThrow(/must be owner/);
    await expect(sql('create role evil superuser')).rejects.toThrow(/permission denied/);
    await expect(sql(`set session_replication_role = 'replica'`)).rejects.toThrow(/permission denied/);     // the way to switch triggers off for a session
  });
  it('the append-only rules still hold for it', async () => {
    await expect(sql(`update audit_events set action='x'`)).rejects.toThrow();
    await expect(sql('delete from audit_events')).rejects.toThrow();
  });
  it('tables added by a later migration are usable too (default privileges)', async () => {
    await t.db.exec('reset role');
    await t.db.exec('create table later_table(id serial primary key, v text)');
    await t.db.exec('set role missoublin_app');
    await sql(`insert into later_table(v) values ('ok')`); expect((await sql('select v from later_table')).rows[0].v).toBe('ok');
    await t.db.exec('reset role'); await t.db.exec('drop table later_table'); await t.db.exec('set role missoublin_app');
  });
});
