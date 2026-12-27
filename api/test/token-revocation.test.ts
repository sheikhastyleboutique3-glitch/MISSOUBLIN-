import request from 'supertest';
import jwt from 'jsonwebtoken';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW, SECRET } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const me = (tok: string) => http().get('/v1/me').set('Authorization', `Bearer ${tok}`);
const login = async (e: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: e, password: pw })).body;

beforeAll(async () => { t = await setup(); for (const n of ['a', 'b', 'c', 'd']) await seedUser(t.db, t.boot, `${n}@rev.dz`); });
afterAll(async () => { await t.app.close(); });

describe('access tokens stop working as soon as their sign-in ends', () => {
  it('after logout the access token is refused at once, while another sign-in of the same person keeps working', async () => {
    const one = await login('a@rev.dz'); const two = await login('a@rev.dz');
    expect((await me(one.accessToken)).status).toBe(200);
    expect((await http().post('/v1/auth/logout').send({ refreshToken: one.refreshToken })).status).toBe(204);
    expect((await me(one.accessToken)).status).toBe(401);
    expect((await me(two.accessToken)).status).toBe(200);
  });

  it('a refresh keeps the sign-in: the old and the new access token both work until logout, then neither does', async () => {
    const s = await login('b@rev.dz');
    const r = (await http().post('/v1/auth/refresh').send({ refreshToken: s.refreshToken })).body;
    expect((await me(s.accessToken)).status).toBe(200); expect((await me(r.accessToken)).status).toBe(200);
    await http().post('/v1/auth/logout').send({ refreshToken: r.refreshToken });
    expect((await me(s.accessToken)).status).toBe(401); expect((await me(r.accessToken)).status).toBe(401);
  });

  it('reuse of a rotated refresh token and a password change end every access token of that person', async () => {
    const s = await login('c@rev.dz'); const other = await login('c@rev.dz');
    await http().post('/v1/auth/refresh').send({ refreshToken: s.refreshToken });
    expect((await http().post('/v1/auth/refresh').send({ refreshToken: s.refreshToken })).status).toBe(401);   // reuse detected
    expect((await me(s.accessToken)).status).toBe(401); expect((await me(other.accessToken)).status).toBe(401);
    const d = await login('d@rev.dz');
    await http().post('/v1/me/password').set('Authorization', `Bearer ${d.accessToken}`).send({ currentPassword: PW, newPassword: 'another-long-password-9' });
    expect((await me(d.accessToken)).status).toBe(401);
  });

  it('a validly signed token without a sign-in, or with someone else\'s sign-in, is refused', async () => {
    const id = (await t.db.query(`select id from users where email='a@rev.dz'`)).rows[0].id;
    const cid = t.boot.companyId;
    expect((await me(jwt.sign({ sub: id, cid }, SECRET, { algorithm: 'HS256', expiresIn: 900 }))).status).toBe(401);
    const b = await login('b@rev.dz'); const fam = (jwt.decode(b.accessToken) as any).fam;
    expect((await me(jwt.sign({ sub: id, cid, fam }, SECRET, { algorithm: 'HS256', expiresIn: 900 }))).status).toBe(401);
    expect((await me(jwt.sign({ sub: id, cid, fam: "x' or 1=1" }, SECRET, { algorithm: 'HS256', expiresIn: 900 }))).status).toBe(401);
  });
});
