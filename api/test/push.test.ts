import request from 'supertest';
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { allowedEndpoint, encryptPayload, generateVapidKeys, vapidHeader } from '../src/modules/notifications/webpush';
import { pushFromEnv, PushService } from '../src/modules/notifications/push.service';

const hmac = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest();
/** What a browser does with a pushed message (RFC 8291), written independently of the sender. */
function receive(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, auth: Buffer): string {
  const salt = body.subarray(0, 16); const idlen = body[20]; const as = body.subarray(21, 21 + idlen); const ct = body.subarray(21 + idlen);
  const e = createECDH('prime256v1'); e.setPrivateKey(uaPrivate); const shared = e.computeSecret(as);
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, as, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const d = createDecipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'latin1')).subarray(0, 16), hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'latin1')).subarray(0, 12));
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);               // last-record delimiter
  return plain.subarray(0, plain.length - 1).toString();
}
const phone = () => { const e = createECDH('prime256v1'); e.generateKeys(); return { e, pub: e.getPublicKey(), priv: e.getPrivateKey(), auth: Buffer.from('0123456789abcdef') }; };

describe('Web Push encryption and signature', () => {
  it('matches the worked example of RFC 8291 (appendix A) byte for byte', () => {
    const as = createECDH('prime256v1'); as.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
    const out = encryptPayload(Buffer.from('When I grow up, I want to be a watermelon'), 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), as);
    expect(out.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  it('a phone can read what was sent to it, and a different message key every time', () => {
    const p = phone(); const msg = JSON.stringify({ body: 'طلب جديد ORD-1' });
    const a = encryptPayload(Buffer.from(msg), p.pub.toString('base64url'), p.auth.toString('base64url')); const b = encryptPayload(Buffer.from(msg), p.pub.toString('base64url'), p.auth.toString('base64url'));
    expect(receive(a, p.priv, p.pub, p.auth)).toBe(msg); expect(a.equals(b)).toBe(false);
    expect(() => receive(a, phone().priv, p.pub, p.auth)).toThrow();            // another phone cannot
    expect(() => encryptPayload(Buffer.from('x'), 'short', p.auth.toString('base64url'))).toThrow(/p256dh/);
  });
  it('signs a VAPID token for the push service\'s origin that verifies with the public key', () => {
    const k = generateVapidKeys(); const h = vapidHeader('https://fcm.googleapis.com/fcm/send/abc', k, 'mailto:ops@missoublin.dz', Date.UTC(2030, 0, 1));
    const [, tok, key] = /^vapid t=([^,]+), k=(.+)$/.exec(h)!; expect(key).toBe(k.publicKey);
    const [hd, bd, sig] = tok.split('.'); const claims = JSON.parse(Buffer.from(bd, 'base64url').toString());
    expect(claims).toEqual({ aud: 'https://fcm.googleapis.com', exp: Date.UTC(2030, 0, 1) / 1000 + 43200, sub: 'mailto:ops@missoublin.dz' });
    const pub = Buffer.from(k.publicKey, 'base64url'); const jwk = { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') };
    expect(verify('sha256', Buffer.from(`${hd}.${bd}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))).toBe(true);
  });
  it('only calls real push services over https: never an address chosen by a subscriber', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/QX', 'https://updates.push.services.mozilla.com/wpush/v2/x']) expect(allowedEndpoint(ok)).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.dz/x', 'https://127.0.0.1/x', 'https://localhost:3000/v1', 'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'nonsense'])
      expect(allowedEndpoint(bad), bad).toBe(false);
  });
  it('the configuration is all or nothing', () => {
    expect(pushFromEnv({})).toBeNull(); const k = generateVapidKeys();
    expect(pushFromEnv({ PUSH_VAPID_PUBLIC_KEY: k.publicKey, PUSH_VAPID_PRIVATE_KEY: k.privateKey, PUSH_SUBJECT: 'mailto:a@b.dz' })).toMatchObject({ subject: 'mailto:a@b.dz' });
    expect(() => pushFromEnv({ PUSH_VAPID_PUBLIC_KEY: k.publicKey })).toThrow(/all three/);
    expect(() => pushFromEnv({ PUSH_VAPID_PUBLIC_KEY: 'x', PUSH_VAPID_PRIVATE_KEY: 'y', PUSH_SUBJECT: 'mailto:a@b.dz' })).toThrow(/not valid/);
    expect(() => pushFromEnv({ PUSH_VAPID_PUBLIC_KEY: k.publicKey, PUSH_VAPID_PRIVATE_KEY: k.privateKey, PUSH_SUBJECT: 'me' })).toThrow(/PUSH_SUBJECT/);
  });
});

describe('push delivery', () => {
  let t: Awaited<ReturnType<typeof setup>>; const sent: { url: string; headers: any; body: Buffer }[] = []; let status = 201;
  const keys = generateVapidKeys(); const p = phone(); const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-1';
  const fake = (async (url: string, init: any) => { sent.push({ url, headers: init.headers, body: Buffer.from(init.body) }); return new Response(null, { status }); }) as any;
  const http = () => request(t.app.getHttpServer());
  let tok: string, uid: string;
  beforeAll(async () => {
    t = await setup(undefined, { push: { keys, subject: 'mailto:ops@missoublin.dz', fetchImpl: fake } });
    uid = await seedUser(t.db, t.boot, 'push@x.dz'); tok = (await http().post('/v1/auth/login').send({ identifier: 'push@x.dz', password: PW })).body.accessToken;
  });
  afterAll(async () => { await t.app.close(); });
  const sub = (b: object) => http().post('/v1/push/subscriptions').set('Authorization', `Bearer ${tok}`).send(b);
  it('a signed-in person registers a phone; bad addresses and keys are refused', async () => {
    expect((await http().get('/v1/push/status').set('Authorization', `Bearer ${tok}`)).body).toEqual({ enabled: true, publicKey: keys.publicKey, devices: 0 });
    expect((await sub({ endpoint: 'https://evil.example/x', keys: { p256dh: p.pub.toString('base64url'), auth: p.auth.toString('base64url') } })).body.code).toBe('push_endpoint_not_allowed');
    expect((await sub({ endpoint: ENDPOINT, keys: { p256dh: 'AAAA', auth: p.auth.toString('base64url') } })).body.code).toBe('push_keys_invalid');
    expect((await sub({ endpoint: ENDPOINT, keys: { p256dh: p.pub.toString('base64url'), auth: p.auth.toString('base64url') } })).body).toEqual({ subscribed: true });
    expect((await http().post('/v1/push/subscriptions').send({})).status).toBe(401);
  });
  it('a new notification reaches the phone once, encrypted, in the person\'s language, signed for that service', async () => {
    await t.db.query(`insert into notifications(user_id,kind,params) values ($1,'new_order',$2)`, [uid, JSON.stringify({ order: 'ORD-00000042', total: '1200.00' })]);
    const svc = t.get(PushService);
    expect(await svc.deliverPending()).toEqual({ sent: 1, failed: 0, removed: 0 });
    expect(sent).toHaveLength(1); expect(sent[0].url).toBe(ENDPOINT); expect(sent[0].headers['content-encoding']).toBe('aes128gcm'); expect(sent[0].headers.authorization).toMatch(/^vapid t=.+, k=/);
    const msg = JSON.parse(receive(sent[0].body, p.priv, p.pub, p.auth));
    expect(msg).toEqual({ title: 'MISSOUBLIN', body: 'طلب جديد ORD-00000042 (1200.00 دج). اقبلو ولا ارفضو.', url: '/', tag: 'new_order' });
    expect(await svc.deliverPending()).toEqual({ sent: 0, failed: 0, removed: 0 }); expect(sent).toHaveLength(1);   // never twice
  });
  it('old notifications are not pushed, a phone that is gone is removed, and repeated failures retire a device', async () => {
    const svc = t.get(PushService);
    await t.db.query(`insert into notifications(user_id,kind,params,created_at) values ($1,'new_order','{}', now() - interval '2 hours')`, [uid]);
    expect((await svc.deliverPending()).sent).toBe(0);
    status = 410; await t.db.query(`insert into notifications(user_id,kind,params) values ($1,'new_job',$2)`, [uid, JSON.stringify({ order: 'ORD-1' })]);
    expect(await svc.deliverPending()).toEqual({ sent: 0, failed: 0, removed: 1 });
    expect((await t.db.query('select count(*)::int n from push_subscriptions')).rows[0].n).toBe(0);
    status = 500; await sub({ endpoint: ENDPOINT, keys: { p256dh: p.pub.toString('base64url'), auth: p.auth.toString('base64url') } });
    for (let i = 0; i < 5; i++) { await t.db.query(`insert into notifications(user_id,kind,params) values ($1,'new_job',$2)`, [uid, JSON.stringify({ order: `ORD-${i}` })]); await svc.deliverPending(); }
    expect((await t.db.query('select count(*)::int n from push_subscriptions')).rows[0].n).toBe(0);
    status = 201;
  });
  it('without configuration push is off and says so; nothing is sent', async () => {
    const t2 = await setup(); try {
      const k = (await request(t2.app.getHttpServer()).post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken;
      expect((await request(t2.app.getHttpServer()).get('/v1/push/status').set('Authorization', `Bearer ${k}`)).body).toEqual({ enabled: false, publicKey: null, devices: 0 });
      expect((await request(t2.app.getHttpServer()).post('/v1/push/subscriptions').set('Authorization', `Bearer ${k}`).send({ endpoint: ENDPOINT, keys: { p256dh: p.pub.toString('base64url'), auth: p.auth.toString('base64url') } })).body.code).toBe('push_not_configured');
      expect(await t2.get(PushService).deliverPending()).toEqual({ sent: 0, failed: 0, removed: 0 });
    } finally { await t2.app.close(); }
  });
});
