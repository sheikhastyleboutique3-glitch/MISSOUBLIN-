import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = (id: string, pw: string) => http().post('/v1/auth/login').send({ identifier: id, password: pw });
const lastCode = (phone: string) => t.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0];
const A = '/v1/auth/password';
let admin: string, staffId: string, refresh: string;
const PHONE = '0557111222', MPHONE = '0661999888';

beforeAll(async () => {
  t = await setup();
  await http().post('/v1/shop/register').send({ phone: PHONE, fullName: 'Cust', password: 'old-pass-1' });
  await http().post('/v1/shop/phone/verify').send({ phone: PHONE, code: lastCode(PHONE) });
  refresh = (await login(PHONE, 'old-pass-1')).body.refreshToken;
  await http().post('/v1/merchant/register').send({ businessName: 'Shop', ownerName: 'Owner', email: 'mr@m.dz', phone: MPHONE, password: PW });
  await seedUser(t.db, t.boot, 'ita@test.dz', 'it_admin'); admin = (await login('ita@test.dz', PW)).body.accessToken;
  staffId = await seedUser(t.db, t.boot, 'staff@test.dz', 'hr');
});
afterAll(async () => { await t.app.close(); });

describe('reset by SMS code (customers, merchants, drivers)', () => {
  it('answers the same for unknown numbers and staff numbers, and sends nothing', async () => {
    await t.db.query(`update users set phone='+213550000077' where email='staff@test.dz'`);
    const before = t.sms.sent.length;
    expect((await http().post(`${A}/forgot`).send({ phone: '0550000099' })).body).toEqual({ ok: true });
    expect((await http().post(`${A}/forgot`).send({ phone: '0550000077' })).body).toEqual({ ok: true });
    expect(t.sms.sent.length).toBe(before); // staff never get a reset code by SMS
  });
  it('a sign-up code cannot reset a password, and a reset code cannot verify a phone', async () => {
    await http().post('/v1/shop/register').send({ phone: '0557333444', fullName: 'New', password: 'whatever-1' });
    const signup = lastCode('0557333444');
    expect((await http().post(`${A}/forgot`).send({ phone: '0557333444' })).status).toBe(200); // unverified customers may reset too
    expect((await http().post(`${A}/reset`).send({ phone: '0557333444', code: signup, password: 'brand-new-1' })).body.code).toBe('invalid_otp');
    const reset = lastCode('0557333444');
    expect((await http().post('/v1/shop/phone/verify').send({ phone: '0557333444', code: reset })).body.code).toBe('invalid_otp');
    const older = () => t.db.query(`update phone_otps set created_at = created_at - interval '2 minutes'`);
    await older(); await http().post('/v1/shop/phone/resend').send({ phone: '0557333444' }); const signup2 = lastCode('0557333444'); // a newer sign-up code
    expect((await http().post(`${A}/reset`).send({ phone: '0557333444', code: reset, password: 'brand-new-1' })).body).toEqual({ ok: true }); // still finds its own reset code
    await older(); await http().post(`${A}/forgot`).send({ phone: '0557333444' }); // a newer reset code
    expect((await http().post('/v1/shop/phone/verify').send({ phone: '0557333444', code: signup2 })).body.verified).toBe(true); // still finds its own sign-up code
  });
  it('a wrong code counts as an attempt; the right code sets the password, ends every session and unlocks the account', async () => {
    await t.db.query(`update users set failed_attempts=5, locked_until=now() + interval '10 minutes' where phone=$1`, [normalizePhone(PHONE)]);
    expect((await http().post(`${A}/forgot`).send({ phone: PHONE })).status).toBe(200);
    expect((await http().post(`${A}/forgot`).send({ phone: PHONE })).body.code).toBe('otp_too_soon');
    const code = lastCode(PHONE);
    expect((await http().post(`${A}/reset`).send({ phone: PHONE, code: '000000' === code ? '111111' : '000000', password: 'new-pass-22' })).body.code).toBe('invalid_otp');
    expect((await http().post(`${A}/reset`).send({ phone: PHONE, code, password: 'short' })).body.code).toBe('weak_password_customer');
    expect((await http().post(`${A}/reset`).send({ phone: PHONE, code, password: 'new-pass-22' })).body).toEqual({ ok: true });
    expect((await http().post(`${A}/reset`).send({ phone: PHONE, code, password: 'new-pass-33' })).body.code).toBe('invalid_otp'); // single use
    expect((await http().post('/v1/auth/refresh').send({ refreshToken: refresh })).status).toBe(401);
    expect((await login(PHONE, 'old-pass-1')).status).toBe(401);
    expect((await login(PHONE, 'new-pass-22')).body.accessToken).toBeTruthy();
    expect((await t.db.query(`select 1 from auth_events e join users u on u.id=e.user_id where e.event='password_reset_by_sms' and u.phone=$1`, [normalizePhone(PHONE)])).rowCount).toBe(1);
  });
  it('merchants need the longer password', async () => {
    await http().post(`${A}/forgot`).send({ phone: MPHONE });
    const code = lastCode(MPHONE);
    expect((await http().post(`${A}/reset`).send({ phone: MPHONE, code, password: 'short-pass' })).body.code).toBe('weak_password');
    expect((await http().post(`${A}/reset`).send({ phone: MPHONE, code, password: 'merchant-long-pass' })).body).toEqual({ ok: true });
    expect((await login('mr@m.dz', 'merchant-long-pass')).body.accessToken).toBeTruthy();
  });
});

describe('reset link for staff (issued by an administrator)', () => {
  it('needs the account-recovery permission, a reason, a staff target, and never the issuer themselves', async () => {
    const hr = (await login('staff@test.dz', PW)).body.accessToken;
    expect((await as(hr).post(`/v1/users/${staffId}/password-reset-link`, { reason: 'Forgot password' })).status).toBe(403);
    const me = (await as(admin).get('/v1/me/profile')).body.id;
    expect((await as(admin).post(`/v1/users/${me}/password-reset-link`, { reason: 'Forgot password' })).body.code).toBe('cannot_change_own_status');
    const cust = (await t.db.query(`select id from users where phone=$1`, [normalizePhone(PHONE)])).rows[0].id;
    expect((await as(admin).post(`/v1/users/${cust}/password-reset-link`, { reason: 'Forgot password' })).body.code).toBe('reset_by_sms_only');
  });
  it('a link works once, ends sessions, keeps only a hash, and a newer link cancels the older one', async () => {
    const old = (await login('staff@test.dz', PW)).body.refreshToken;
    const l1 = (await as(admin).post(`/v1/users/${staffId}/password-reset-link`, { reason: 'Forgot password in person' })).body;
    const l2 = (await as(admin).post(`/v1/users/${staffId}/password-reset-link`, { reason: 'Forgot password in person' })).body;
    expect(l2.token).toBeTruthy(); expect(l2.expiresAt).toBeTruthy();
    expect((await t.db.query('select 1 from password_reset_tokens where token_hash=$1', [l2.token])).rowCount).toBe(0); // the token itself is not stored
    expect((await http().post(`${A}/reset-link`).send({ token: l1.token, password: 'a-very-long-pass-1' })).body.code).toBe('reset_link_invalid');
    expect((await http().post(`${A}/reset-link`).send({ token: l2.token, password: 'too-short' })).body.code).toBe('weak_password');
    expect((await http().post(`${A}/reset-link`).send({ token: l2.token, password: 'a-very-long-pass-1' })).body).toEqual({ ok: true });
    expect((await http().post(`${A}/reset-link`).send({ token: l2.token, password: 'a-very-long-pass-2' })).body.code).toBe('reset_link_invalid');
    expect((await http().post('/v1/auth/refresh').send({ refreshToken: old })).status).toBe(401);
    expect((await login('staff@test.dz', 'a-very-long-pass-1')).body.accessToken).toBeTruthy();
    expect((await t.db.query(`select reason from audit_events where action='password.reset_link_issued' and entity_id=$1`, [staffId])).rows[0].reason).toBe('Forgot password in person');
  });
  it('an expired link is refused', async () => {
    const l = (await as(admin).post(`/v1/users/${staffId}/password-reset-link`, { reason: 'Forgot password again' })).body;
    await t.db.query(`update password_reset_tokens set expires_at = now() - interval '1 minute' where used_at is null`);
    expect((await http().post(`${A}/reset-link`).send({ token: l.token, password: 'a-very-long-pass-9' })).body.code).toBe('reset_link_invalid');
  });
});
