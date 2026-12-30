import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, PW } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const cookieOf = (r: any, name: string) => ((r.headers['set-cookie'] ?? []) as string[]).find(c => c.startsWith(`${name}=`));
const valueOf = (c?: string) => c?.split(';')[0].split('=').slice(1).join('=');
beforeAll(async () => { t = await setup(); });
afterAll(async () => { await t.app.close(); });

describe('refresh token in an httpOnly cookie (gap 25)', () => {
  it('with X-App the token is set as a strict, https-only, script-proof cookie for /v1/auth only, and left out of the answer', async () => {
    const r = await http().post('/v1/auth/login').set('X-App', 'shop').send({ identifier: 'ceo@test.dz', password: PW });
    expect(r.status).toBe(200); expect(r.body.accessToken).toBeTruthy(); expect(r.body.refreshToken).toBeUndefined();
    const c = cookieOf(r, 'msb_rt_shop')!;
    expect(c).toMatch(/; Path=\/v1\/auth; HttpOnly; SameSite=Strict; Secure; Max-Age=2592000$/);
  });
  it('the back office cookie lasts only for the browser session', async () => {
    const c = cookieOf(await http().post('/v1/auth/login').set('X-App', 'backoffice').send({ identifier: 'ceo@test.dz', password: PW }), 'msb_rt_backoffice')!;
    expect(c).not.toMatch(/Max-Age|Expires/);
  });
  it('refresh reads the cookie of that app only, rotates it, and the old one is refused (reuse ends the sign-in)', async () => {
    const l = await http().post('/v1/auth/login').set('X-App', 'merchant').send({ identifier: 'ceo@test.dz', password: PW });
    const v1 = valueOf(cookieOf(l, 'msb_rt_merchant'));
    const r = await http().post('/v1/auth/refresh').set('X-App', 'merchant').set('Cookie', `msb_rt_merchant=${v1}`).send({});
    expect(r.status).toBe(200); expect(r.body.refreshToken).toBeUndefined(); const v2 = valueOf(cookieOf(r, 'msb_rt_merchant')); expect(v2).toBeTruthy(); expect(v2).not.toBe(v1);
    expect((await http().post('/v1/auth/refresh').set('X-App', 'driver').set('Cookie', `msb_rt_merchant=${v2}`).send({})).status).toBe(401);   // another app's cookie is not read
    const reuse = await http().post('/v1/auth/refresh').set('X-App', 'merchant').set('Cookie', `msb_rt_merchant=${v1}`).send({});
    expect(reuse.status).toBe(401); expect(cookieOf(reuse, 'msb_rt_merchant')).toMatch(/Max-Age=0/);      // and the browser is told to forget it
    expect((await http().post('/v1/auth/refresh').set('X-App', 'merchant').set('Cookie', `msb_rt_merchant=${v2}`).send({})).status).toBe(401);   // reuse ended the whole sign-in
  });
  it('without X-App a cookie is never used: another site cannot make the browser refresh for it', async () => {
    const l = await http().post('/v1/auth/login').set('X-App', 'driver').send({ identifier: 'ceo@test.dz', password: PW });
    const v = valueOf(cookieOf(l, 'msb_rt_driver'));
    expect((await http().post('/v1/auth/refresh').set('Cookie', `msb_rt_driver=${v}`).send({})).status).toBe(401);
    expect((await http().post('/v1/auth/refresh').set('X-App', 'evil').set('Cookie', `msb_rt_driver=${v}`).send({})).status).toBe(401);
  });
  it('logout revokes the cookie\'s sign-in and clears it', async () => {
    const l = await http().post('/v1/auth/login').set('X-App', 'shop').send({ identifier: 'ceo@test.dz', password: PW });
    const v = valueOf(cookieOf(l, 'msb_rt_shop'));
    const o = await http().post('/v1/auth/logout').set('X-App', 'shop').set('Cookie', `msb_rt_shop=${v}`).send({});
    expect(o.status).toBe(204); expect(cookieOf(o, 'msb_rt_shop')).toMatch(/Max-Age=0/);
    expect((await http().get('/v1/me').set('Authorization', `Bearer ${l.body.accessToken}`)).status).toBe(401);
  });
  it('without X-App nothing changes for scripts: the token is in the body and no cookie is set', async () => {
    const r = await http().post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW });
    expect(r.body.refreshToken).toBeTruthy(); expect(r.headers['set-cookie']).toBeUndefined();
  });
  it('COOKIE_SECURE=false drops only the https-only flag, for a plain-http trial', async () => {
    process.env.COOKIE_SECURE = 'false';
    try { const c = cookieOf(await http().post('/v1/auth/login').set('X-App', 'shop').send({ identifier: 'ceo@test.dz', password: PW }), 'msb_rt_shop')!; expect(c).not.toContain('Secure'); expect(c).toContain('HttpOnly'); }
    finally { delete process.env.COOKIE_SECURE; }
  });
});
