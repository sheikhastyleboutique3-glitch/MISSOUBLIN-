import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, PW } from './helpers';
import { pageSql } from '../src/common/paging';

let t: Awaited<ReturnType<typeof setup>>; let tok: string;
const get = (u: string, page?: string) => { const r = request(t.app.getHttpServer()).get(u).set('Authorization', `Bearer ${tok}`); return page === undefined ? r : r.set('X-Page', page); };
beforeAll(async () => {
  t = await setup(); tok = (await request(t.app.getHttpServer()).post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken;
  const uid = (await t.db.query(`select id from users where email='ceo@test.dz'`)).rows[0].id;
  for (let i = 0; i < 105; i++) await t.db.query(`insert into notifications(user_id,kind,params,created_at) values ($1,'job_failed',$2, now() - ($3 * interval '1 minute'))`, [uid, JSON.stringify({ title: `n${i}`, error: 'x' }), i]);
});
afterAll(async () => { await t.app.close(); });

describe('paging long lists (gap 19)', () => {
  it('without a page header: the same first rows as before, and it says there is more', async () => {
    const r = await get('/v1/notifications'); expect(r.status).toBe(200);
    expect(r.body).toHaveLength(100); expect(r.body[0].params.title).toBe('n0'); expect(r.headers['x-has-more']).toBe('true'); expect(r.headers['x-page']).toBe('1');
  });
  it('page 2 continues exactly where page 1 stopped, and says it is the end', async () => {
    const one = (await get('/v1/notifications', '1')).body; const two = await get('/v1/notifications', '2');
    expect(two.body.map((n: any) => n.params.title)).toEqual(['n100', 'n101', 'n102', 'n103', 'n104']); expect(two.headers['x-has-more']).toBe('false');
    expect(new Set([...one, ...two.body].map((n: any) => n.id)).size).toBe(105);
    expect((await get('/v1/notifications', '3')).body).toEqual([]);
  });
  it('a nonsense page header is treated as page 1, never reaching the SQL', async () => {
    for (const p of ['0', '-1', 'abc', '1.5', '1; drop table users', '99999999']) { const r = await get('/v1/notifications', p); expect(r.status).toBe(200); expect(r.headers['x-page']).toBe('1'); expect(r.body).toHaveLength(100); }
  });
  it('routes that are not paged lists carry no paging headers; outside a request nothing changes', async () => {
    const r = await get('/v1/me'); expect(r.headers['x-has-more']).toBeUndefined();
    expect(pageSql(300)).toBe('limit 300'); expect(() => pageSql(0)).toThrow(); expect(() => pageSql(1.5)).toThrow();
  });
  it('two requests at the same time keep their own page', async () => {
    const [a, b] = await Promise.all([get('/v1/notifications', '2'), get('/v1/notifications', '1')]);
    expect(a.body).toHaveLength(5); expect(b.body).toHaveLength(100);
  });
});
