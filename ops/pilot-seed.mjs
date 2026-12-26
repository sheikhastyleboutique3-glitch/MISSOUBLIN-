#!/usr/bin/env node
// PILOT ONLY: creates a small, clearly labelled set of test accounts through the public API,
// so the same permission checks, validation and audit trail apply as for real data.
// It creates: one test category, two test merchants (approved, one branch, a few products each)
// and two test drivers (approved). It does NOT create customers: testers register on their own phones.
// It does NOT set commission, fees, tax or any legal value: those stay at their current settings.
//
// Usage (Node 18+, no packages needed):
//   API_URL=http://127.0.0.1:3000 OWNER_EMAIL=... OWNER_PASSWORD=... [OWNER_MFA_CODE=123456] \
//   PILOT_WILAYA=Alger PILOT_COMMUNE="Bab Ezzouar" node ops/pilot-seed.mjs
//
// Safe to run twice: anything that already exists is reported and left unchanged.
// Passwords are generated here and printed ONCE. Store them safely and give each one only to its tester.
import { randomBytes } from 'node:crypto';

const env = process.env;
const API = (env.API_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const wilaya = env.PILOT_WILAYA ?? 'Alger', commune = env.PILOT_COMMUNE ?? 'Pilot';
const out = (s) => process.stdout.write(s + '\n');

class ApiError extends Error { constructor(status, body) { super(`HTTP ${status}: ${JSON.stringify(body)}`); this.status = status; this.body = body; } }
async function call(method, path, body, token, tries = 4) {
  for (;;) {
    try { return await call1(method, path, body, token); }
    catch (e) {
      // Sign-in and registration are rate limited per address (10 a minute by default): wait as the server asks, then retry.
      if (!(e instanceof ApiError) || e.status !== 429 || --tries <= 0) throw e;
      const wait = Math.min(Math.max(Number(e.retryAfter) || 5, 1), 65);
      process.stderr.write(`rate limited by the server, waiting ${wait}s...\n`);
      await new Promise(res => setTimeout(res, wait * 1000));
    }
  }
}
async function call1(method, path, body, token) {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) { const e = new ApiError(r.status, data); e.retryAfter = r.headers.get('retry-after'); throw e; }
  return data;
}
const password = () => 'Pilot-' + randomBytes(12).toString('base64url');   // 22 characters
async function login(identifier, pw, mfaCode) {
  const r = await call('POST', '/v1/auth/login', { identifier, password: pw });
  if (!r.mfaRequired) return r.accessToken;
  if (!mfaCode) throw new Error('The owner account uses two-step sign-in: set OWNER_MFA_CODE to a current code and run again');
  return (await call('POST', '/v1/auth/mfa', { mfaToken: r.mfaToken, code: mfaCode })).accessToken;
}

export const PLAN = {
  category: { code: 'pilot_food', names: { dz: 'ماكلة (تجربة)', ar: 'مطاعم (تجربة)', fr: 'Restauration (essai)', en: 'Food (pilot)' } },
  // Prices are test figures for the pilot only, not real menus.
  merchants: [
    { key: 'm1', businessName: 'PILOT - مطعم التجربة 1', ownerName: 'Pilot Merchant 1', email: 'pilot-merchant1@missoublin.invalid', phone: '0550000101',
      products: [{ name: 'طاجين (تجربة)', basePrice: 700 }, { name: 'شوربة (تجربة)', basePrice: 300 }, { name: 'مشروب (تجربة)', basePrice: 100 }] },
    { key: 'm2', businessName: 'PILOT - حانوت التجربة 2', ownerName: 'Pilot Merchant 2', email: 'pilot-merchant2@missoublin.invalid', phone: '0550000102',
      products: [{ name: 'خبز (تجربة)', basePrice: 50 }, { name: 'حليب (تجربة)', basePrice: 120, trackStock: true, stockQty: 20 }] },
  ],
  drivers: [
    { key: 'd1', fullName: 'PILOT Driver 1', phone: '0550000201', vehicleType: 'motorcycle' },
    { key: 'd2', fullName: 'PILOT Driver 2', phone: '0550000202', vehicleType: 'car' },
  ],
};

export async function seed() {
  if (!env.OWNER_EMAIL || !env.OWNER_PASSWORD) throw new Error('OWNER_EMAIL and OWNER_PASSWORD are required');
  const owner = await login(env.OWNER_EMAIL, env.OWNER_PASSWORD, env.OWNER_MFA_CODE);
  const created = [], existing = [];

  try { await call('POST', '/v1/admin/categories', PLAN.category, owner); created.push(`category ${PLAN.category.code}`); }
  catch (e) { if (e.status === 409) existing.push(`category ${PLAN.category.code}`); else throw e; }

  for (const m of PLAN.merchants) {
    const pw = password(); let id;
    try { id = (await call('POST', '/v1/merchant/register', { businessName: m.businessName, ownerName: m.ownerName, email: m.email, phone: m.phone, password: pw, categoryCode: PLAN.category.code })).id; }
    catch (e) { if (e.status === 409) { existing.push(`merchant ${m.email} (password unchanged)`); continue; } throw e; }
    // No commissionRate: commission is a commercial term that management sets per merchant.
    await call('POST', `/v1/admin/merchants/${id}/decision`, { status: 'approved', reason: 'PILOT test account, documents not checked' }, owner);
    const tok = await login(m.email, pw);
    await call('POST', '/v1/merchant/branches', { name: `${m.businessName} - branch`, wilaya, commune, street: 'Pilot street' }, tok);
    for (const p of m.products) await call('POST', '/v1/merchant/products', p, tok);
    created.push(`merchant ${m.businessName}`);
    out(`MERCHANT  ${m.businessName}\n  sign in at /merchant/ with: ${m.email}  password: ${pw}`);
  }

  for (const d of PLAN.drivers) {
    const pw = password(); let id;
    try { id = (await call('POST', '/v1/driver/register', { fullName: d.fullName, phone: d.phone, password: pw, vehicleType: d.vehicleType })).id; }
    catch (e) { if (e.status === 409) { existing.push(`driver ${d.phone} (password unchanged)`); continue; } throw e; }
    await call('POST', `/v1/admin/drivers/${id}/decision`, { status: 'approved', reason: 'PILOT test account, documents not checked' }, owner);
    created.push(`driver ${d.fullName}`);
    out(`DRIVER    ${d.fullName}\n  sign in at /driver/ with: ${d.phone}  password: ${pw}`);
  }

  out(`\nCreated: ${created.length ? created.join(', ') : 'nothing'}`);
  if (existing.length) out(`Already there, left unchanged: ${existing.join(', ')}`);
  out('Passwords above are shown only once. Customers are not created: testers register at /shop/ on their own phones.');
  return { created, existing };
}

if (import.meta.url === `file://${process.argv[1]}`) seed().catch(e => { console.error(e.message); process.exit(1); });
