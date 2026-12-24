import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW, ENC } from './helpers';
import { hotp, totpStep, verifyTotp, base32Decode, base32Encode } from '../src/common/totp';
import { Cipher } from '../src/common/crypto';

describe('TOTP (RFC 6238 vectors)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it('matches the RFC test values', () => {
    expect(hotp(secret, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(hotp(secret, Math.floor(1111111109 / 30), 8)).toBe('07081804');
  });
  it('accepts +-1 step and rejects further or malformed codes', () => {
    const now = 1_700_000_000_000; const s = totpStep(now);
    expect(verifyTotp(secret, hotp(secret, s), now)).toBe(s);
    expect(verifyTotp(secret, hotp(secret, s - 1), now)).toBe(s - 1);
    expect(verifyTotp(secret, hotp(secret, s + 2), now)).toBeNull();
    expect(verifyTotp(secret, '12345', now)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now)).toBeNull();
  });
  it('base32 round-trips', () => { const b = Buffer.from('hello world!'); expect(base32Decode(base32Encode(b))).toEqual(b); });
});

describe('Cipher', () => {
  const c = new Cipher(ENC);
  it('round-trips and uses fresh IVs', () => {
    const a = c.encrypt('secret'), b = c.encrypt('secret');
    expect(a).not.toBe(b); expect(c.decrypt(a)).toBe('secret');
  });
  it('detects tampering and wrong keys', () => {
    const x = c.encrypt('secret').split('.'); x[3] = Buffer.from('zzzzzz').toString('base64url');
    expect(() => c.decrypt(x.join('.'))).toThrow();
    expect(() => new Cipher('another-key-another-key-another-key-9').decrypt(c.encrypt('s'))).toThrow();
    expect(() => new Cipher('short')).toThrow();
  });
});

describe('two-step verification', () => {
  let t: Awaited<ReturnType<typeof setup>>; let uid: string; let tok: string; let secret: string; let recovery: string[];
  const http = () => request(t.app.getHttpServer());
  const login = (email: string) => http().post('/v1/auth/login').send({ email, password: PW });
  const auth = (tk: string) => ({ post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tk}`).send(b) });
  const resetStep = () => t.db.query('update mfa_factors set last_step = 0 where user_id=$1', [uid]);
  beforeAll(async () => {
    t = await setup();
    uid = await seedUser(t.db, t.boot, 'mfa@test.dz', 'hr');
    tok = (await login('mfa@test.dz')).body.accessToken;
  });
  afterAll(async () => { await t.app.close(); });

  it('stores the secret encrypted and stays inactive until a valid code is given', async () => {
    const r = await auth(tok).post('/v1/me/mfa/setup');
    expect(r.status).toBe(201); secret = r.body.secret; expect(r.body.otpauthUrl).toContain('otpauth://totp/');
    const row = (await t.db.query('select secret_enc, enabled from mfa_factors where user_id=$1', [uid])).rows[0];
    expect(row.secret_enc).not.toContain(secret); expect(row.enabled).toBe(false);
    expect((await login('mfa@test.dz')).body.accessToken).toBeTruthy(); // still password-only
    expect((await auth(tok).post('/v1/me/mfa/enable', { code: '000000' })).status).toBe(401);
  });
  it('enables with a valid code and returns recovery codes once (stored hashed)', async () => {
    const r = await auth(tok).post('/v1/me/mfa/enable', { code: hotp(secret, totpStep()) });
    expect(r.status).toBe(200); recovery = r.body.recoveryCodes; expect(recovery).toHaveLength(8);
    const hashes = (await t.db.query('select code_hash from mfa_recovery_codes where user_id=$1', [uid])).rows.map((x: any) => x.code_hash);
    expect(hashes).not.toContain(recovery[0]);
  });
  it('login now needs the second factor, and the challenge token is useless as an access token', async () => {
    const r = await login('mfa@test.dz');
    expect(r.body.mfaRequired).toBe(true); expect(r.body.accessToken).toBeUndefined();
    expect((await http().get('/v1/me').set('Authorization', `Bearer ${r.body.mfaToken}`)).status).toBe(401);
  });
  it('completes login with a valid code and rejects replay of the same code', async () => {
    await resetStep();
    const code = hotp(secret, totpStep());
    const ch = (await login('mfa@test.dz')).body.mfaToken;
    const ok = await http().post('/v1/auth/mfa').send({ mfaToken: ch, code });
    expect(ok.status).toBe(200); expect(ok.body.accessToken).toBeTruthy();
    const ch2 = (await login('mfa@test.dz')).body.mfaToken;
    expect((await http().post('/v1/auth/mfa').send({ mfaToken: ch2, code })).status).toBe(401);
  });
  it('recovery codes work exactly once', async () => {
    const ch = (await login('mfa@test.dz')).body.mfaToken;
    expect((await http().post('/v1/auth/mfa').send({ mfaToken: ch, code: recovery[0] })).status).toBe(200);
    const ch2 = (await login('mfa@test.dz')).body.mfaToken;
    expect((await http().post('/v1/auth/mfa').send({ mfaToken: ch2, code: recovery[0] })).status).toBe(401);
  });
  it('wrong codes count toward the same lockout', async () => {
    for (let i = 0; i < 5; i++) {
      const ch = (await login('mfa@test.dz')).body.mfaToken;
      if (!ch) break;
      await http().post('/v1/auth/mfa').send({ mfaToken: ch, code: '111111' });
    }
    expect((await login('mfa@test.dz')).status).toBe(401);
    await t.db.query('update users set locked_until=null, failed_attempts=0 where id=$1', [uid]);
  });
  it('an admin with the reset permission can recover the account, with a reason, and sessions are revoked', async () => {
    await seedUser(t.db, t.boot, 'it@test.dz', 'it_admin'); const itTok = (await login('it@test.dz')).body.accessToken;
    const before = (await login('mfa@test.dz')).body; expect(before.mfaRequired).toBe(true);
    expect((await auth(itTok).post(`/v1/users/${uid}/mfa-reset`, { reason: 'lost phone' })).status).toBe(204);
    expect((await login('mfa@test.dz')).body.accessToken).toBeTruthy();
    const hrTok = (await login('mfa@test.dz')).body.accessToken;
    expect((await auth(hrTok).post(`/v1/users/${uid}/mfa-reset`, { reason: 'self' })).status).toBe(403);
    const ev = (await t.db.query(`select reason from audit_events where action='mfa.reset'`)).rows;
    expect(ev[0].reason).toBe('lost phone');
  });
});

describe('settings', () => {
  let t: Awaited<ReturnType<typeof setup>>; let ceo: string; let hr: string;
  const http = () => request(t.app.getHttpServer());
  const tokenOf = async (e: string) => (await http().post('/v1/auth/login').send({ email: e, password: PW })).body.accessToken;
  beforeAll(async () => { t = await setup(); ceo = await tokenOf('ceo@test.dz'); await seedUser(t.db, t.boot, 'hr@test.dz', 'hr'); hr = await tokenOf('hr@test.dz'); });
  afterAll(async () => { await t.app.close(); });
  it('returns defaults, then changed values, with audit before/after and reason', async () => {
    expect((await http().get('/v1/settings').set('Authorization', `Bearer ${ceo}`)).body['company.timezone']).toBe('Africa/Algiers');
    const r = await http().patch('/v1/settings/company.default_language').set('Authorization', `Bearer ${ceo}`).send({ value: 'fr', reason: 'launch in fr' });
    expect(r.status).toBe(200);
    expect((await http().get('/v1/settings').set('Authorization', `Bearer ${ceo}`)).body['company.default_language']).toBe('fr');
    const a = (await t.db.query(`select before, after, reason from audit_events where action='setting.changed'`)).rows[0];
    expect(a.before.value).toBe('dz'); expect(a.after.value).toBe('fr'); expect(a.reason).toBe('launch in fr');
  });
  it('rejects unknown keys, invalid values and unauthorized users', async () => {
    const p = (tk: string, k: string, v: unknown) => http().patch(`/v1/settings/${k}`).set('Authorization', `Bearer ${tk}`).send({ value: v, reason: 'testing' });
    expect((await p(ceo, 'nope.key', 1)).status).toBe(400);
    expect((await p(ceo, 'company.timezone', 'Mars/Base')).status).toBe(400);
    expect((await p(ceo, 'approvals.refund_l1_limit', -5)).status).toBe(400);
    expect((await p(hr, 'company.timezone', 'Africa/Algiers')).status).toBe(403);
    expect((await http().get('/v1/settings').set('Authorization', `Bearer ${hr}`)).status).toBe(403);
  });
});

describe('rate limiting and localized errors', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await setup({ default: { limit: 1000, windowMs: 60000 }, auth: { limit: 3, windowMs: 60000 } }); });
  afterAll(async () => { await t.app.close(); });
  it('answers 429 with Retry-After after too many login attempts', async () => {
    const http = () => request(t.app.getHttpServer());
    for (let i = 0; i < 3; i++) await http().post('/v1/auth/login').send({ email: 'ceo@test.dz', password: PW });
    const r = await http().post('/v1/auth/login').send({ email: 'ceo@test.dz', password: PW });
    expect(r.status).toBe(429); expect(r.body.code).toBe('rate_limited'); expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect((await http().get('/v1/healthz')).status).toBe(200); // other buckets unaffected
  });
  it('localizes error messages by Accept-Language and keeps a stable code', async () => {
    const http = () => request(t.app.getHttpServer());
    const get = (l: string) => http().get('/v1/branches').set('Accept-Language', l);
    const [fr, en, ar, dz] = await Promise.all(['fr-FR', 'en', 'ar-DZ', 'dz'].map(get));
    for (const r of [fr, en, ar, dz]) { expect(r.status).toBe(401); expect(r.body.code).toBe('missing_token'); }
    expect(fr.body.message).toBe('Veuillez d\'abord vous connecter.');
    expect(en.body.message).toBe('Please sign in first.');
    expect(ar.body.message).toContain('تسجيل الدخول');
    expect(dz.body.message).toBe('دخل لحسابك الأول.');
  });
});
