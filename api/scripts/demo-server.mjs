// DEMO ONLY: the real API on an in-memory PostgreSQL (PGlite), filled with made-up example data, for screenshots and trying the screens
// on a laptop. Nothing is saved. Never use it with real data.   npm run build && node scripts/demo-server.mjs   (API on :3000)
import { createRequire } from 'module';
if (process.env.NODE_ENV === 'production') { console.error('demo-server refuses to run with NODE_ENV=production'); process.exit(1); }
const req = createRequire(import.meta.url);
process.env.COOKIE_SECURE = 'false';
const { PGlite } = await import('@electric-sql/pglite');
req('reflect-metadata');
const { NestFactory } = req('@nestjs/core');
const { AppModule } = req('../dist/app.module');
const { configureApp } = req('../dist/setup');
const { migrate } = req('../dist/db/migrate');
const { bootstrapCompany } = req('../dist/modules/identity/bootstrap');
const { MemorySms } = req('../dist/modules/messaging/sms.port');
const { MemoryFileStore } = req('../dist/modules/files/file-store');

class PGliteDb {
  constructor(pg) { this.pg = pg; }
  wrap(c) { return { query: async (t, p) => { const r = await c.query(t, p); return { rows: r.rows, rowCount: Math.max(r.rows.length, r.affectedRows ?? 0) }; } }; }
  query(t, p) { return this.wrap(this.pg).query(t, p); }
  async exec(sql) { await this.pg.exec(sql); }
  async execTx(fn) { await this.pg.transaction(async t => { await fn({ exec: async s => { await t.exec(s); }, query: async (x, p) => { const r = await t.query(x, p); return { rows: r.rows, rowCount: Math.max(r.rows.length, r.affectedRows ?? 0) }; } }); }); }
  tx(fn) { return this.pg.transaction(t => fn(this.wrap(t))); }
  async close() { await this.pg.close(); }
}
const PW = 'demo-password-2030';
const db = new PGliteDb(new PGlite({ parsers: { 1082: v => v } }));
await migrate(db);
const boot = await bootstrapCompany(db, { companyName: 'MISSOUBLIN', ownerEmail: 'demo@missoublin.dz', ownerName: 'Samira Benali', ownerPassword: PW });
const sms = new MemorySms();
const app = configureApp(await NestFactory.create(AppModule.register(db, 'demo-jwt-secret-9f2c1b7e4a6d8035c1e97b2a40f6', 'demo-enc-key-7b2a40f6d3815be7a09c2d4f6e8a1b3', { default: { limit: 1e6, windowMs: 6e4 }, auth: { limit: 1e6, windowMs: 6e4 } }, sms, undefined, new MemoryFileStore()), { logger: ['error'] }));
await app.listen(3000, '127.0.0.1');
const API = 'http://127.0.0.1:3000/v1';
const call = async (m, p, b, tok) => { const r = await fetch(API + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${t}`); return t ? JSON.parse(t) : null; };
const login = async id => (await call('POST', '/auth/login', { identifier: id, password: PW })).accessToken;
const ceo = await login('demo@missoublin.dz');
const q = (s, p) => db.query(s, p);

for (const [k, v, r] of [['orders.delivery_fee_dzd', 200, 'demo'], ['logistics.driver_fee_dzd', 150, 'demo']]) await call('PATCH', `/settings/${k}`, { value: v, reason: r + ' example value' }, ceo);
await call('POST', '/admin/categories', { code: 'food', names: { dz: 'ماكلة', ar: 'مطاعم', fr: 'Restauration', en: 'Food' } }, ceo);
await call('POST', '/admin/categories', { code: 'grocery', names: { dz: 'حانوت', ar: 'بقالة', fr: 'Épicerie', en: 'Grocery' } }, ceo);
const shops = [
  ['Pizzeria El Bahdja', 'food', [['بيتزا مارغريتا', 750], ['بيتزا خضرة', 900], ['كالزوني', 850], ['مشروب', 120]]],
  ['Chawarma Bab El Oued', 'food', [['شاورما دجاج', 450], ['شاورما لحم', 550], ['فريت', 200]]],
  ['Supérette Hydra', 'grocery', [['خبز', 30], ['حليب لتر', 120], ['زيت 1L', 400], ['قهوة 250g', 380]]],
];
const M = [];
for (const [i, [name, cat, prods]] of shops.entries()) {
  const email = `shop${i + 1}@demo.dz`; const r = await call('POST', '/merchant/register', { businessName: name, ownerName: 'Owner ' + (i + 1), email, phone: `066100010${i}`, password: PW, categoryCode: cat });
  await call('POST', `/admin/merchants/${r.id}/decision`, { status: 'approved', reason: 'demo documents checked', commissionRate: 10 }, ceo);
  const tok = await login(email); const b = await call('POST', '/merchant/branches', { name: name + ' - centre', wilaya: 'Alger', commune: ['Bab Ezzouar', 'Bab El Oued', 'Hydra'][i], street: 'Rue Didouche Mourad' }, tok);
  const products = []; for (const [n, p] of prods) products.push((await call('POST', '/merchant/products', { name: n, basePrice: p, trackStock: i === 2, ...(i === 2 ? { stockQty: n === 'حليب لتر' ? 3 : 40 } : {}) }, tok)).id);
  M.push({ id: r.id, tok, branch: b.id, products });
}
const drivers = [];
for (const [i, n] of ['Karim Haddad', 'Yacine Mansouri', 'Nadia Belkacem'].entries()) {
  const r = await call('POST', '/driver/register', { fullName: n, phone: `066200020${i}`, password: PW, vehicleType: i === 2 ? 'car' : 'motorcycle' });
  await call('POST', `/admin/drivers/${r.id}/decision`, { status: 'approved', reason: 'demo licence checked' }, ceo);
  const tok = await login(`066200020${i}`); await call('PATCH', '/driver/availability', { availability: i < 2 ? 'available' : 'offline' }, tok); drivers.push({ id: r.id, tok });
}
const customers = [];
for (const [i, n] of ['Amina Kaci', 'Sofiane Rahmani', 'Lina Ait Ali', 'Mehdi Saadi'].entries()) {
  const phone = `05550000${10 + i}`; await call('POST', '/shop/register', { phone, fullName: n, password: PW });
  await call('POST', '/shop/phone/verify', { phone, code: sms.sent.at(-1).text.match(/\d{6}/)[0] });
  const tok = await login(phone); const a = await call('POST', '/shop/addresses', { label: 'Maison', wilaya: 'Alger', commune: ['Kouba', 'Hydra', 'El Biar', 'Bir Mourad Raïs'][i], street: 'Cité 5 Juillet, bt ' + (i + 3) }, tok);
  customers.push({ tok, addr: a.id, id: (await q(`select id from users where phone=$1`, ['+213' + phone.slice(1)])).rows[0].id });
}
// four weeks of history, written directly (dated in the past), busiest in the evening
let seq = 1000; const day = 86400000;
for (let d = 27; d >= 1; d--) for (let k = 0; k < 6 + ((27 - d) % 5) + (d < 7 ? 3 : 0); k++) {
  const m = M[k % 3]; const c = customers[k % 4]; const hour = [12, 13, 19, 20, 20, 21, 18, 19, 22][k % 9];
  const when = new Date(Date.now() - d * day); when.setUTCHours(hour - 1, (k * 7) % 60, 0, 0);
  const status = k % 11 === 5 ? 'cancelled' : 'completed'; const sub = [1500, 900, 2400, 1250, 780][k % 5];
  const o = (await q(`insert into orders(company_id,order_no,customer_id,merchant_id,merchant_branch_id,type,status,subtotal,delivery_fee,total,delivery_address,payment_method,idempotency_key,created_at)
    values ($1,$2,$3,$4,$5,'food',$6,$7,200,$8,'{"commune":"Hydra","wilaya":"Alger","street":"Rue 1"}','cod',$9,$10) returning id`, [boot.companyId, `ORD-${String(++seq).padStart(8, '0')}`, c.id, m.id, m.branch, status, sub, sub + 200, 'h' + seq, when])).rows[0].id;
  await q(`insert into order_items(order_id,product_id,name,unit_price,qty,line_total) select $1,id,name,base_price,2,base_price*2 from products where id=$2`, [o, m.products[k % m.products.length]]);
  if (status === 'completed' && k % 3 === 0) await q(`insert into order_reviews(order_id,customer_id,merchant_id,rating,created_at) values ($1,$2,$3,$4,$5)`, [o, c.id, m.id, [5, 4, 5, 3, 5][k % 5], when]);
  await q(`insert into order_events(order_id,from_status,to_status,actor_kind,created_at) values ($1,'pending','accepted','merchant',$2)`, [o, new Date(when.getTime() + (6 + (k % 9)) * 60000)]);
}
// live orders right now: two waiting for the shop, one being prepared, one out for delivery
const place = async (ci, mi, pi) => { const c = customers[ci]; await call('PUT', '/shop/cart/items', { productId: M[mi].products[pi], qty: 2 }, c.tok); return call('POST', '/shop/orders', { addressId: c.addr, paymentMethod: 'cod' }, c.tok).catch(async e => { throw e; }); };
const placeKey = async (ci, mi, pi) => { const c = customers[ci]; await call('PUT', '/shop/cart/items', { productId: M[mi].products[pi], qty: 2 }, c.tok);
  const r = await fetch(API + '/shop/orders', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${c.tok}`, 'idempotency-key': 'demo-' + Math.random() }, body: JSON.stringify({ addressId: c.addr, paymentMethod: 'cod' }) }); return r.json(); };
void place;
const o1 = await placeKey(0, 0, 0); await placeKey(1, 0, 1); const o3 = await placeKey(2, 1, 0); const o4 = await placeKey(3, 2, 1);
for (const to of ['accepted', 'preparing']) await call('POST', `/merchant/orders/${o3.id}/transition`, { to }, M[1].tok);
for (const to of ['accepted', 'preparing', 'ready']) await call('POST', `/merchant/orders/${o4.id}/transition`, { to }, M[2].tok);
await call('POST', `/admin/dispatch/orders/${o4.id}/assign`, { driverId: drivers[0].id, reason: 'closest to the shop' }, ceo);   // waiting for the driver to accept
const o5 = await placeKey(0, 1, 1); for (const to of ['accepted', 'preparing', 'ready']) await call('POST', `/merchant/orders/${o5.id}/transition`, { to }, M[1].tok);
const a5 = await call('POST', `/admin/dispatch/orders/${o5.id}/assign`, { driverId: drivers[0].id, reason: 'closest to the shop' }, ceo); await call('POST', `/driver/assignments/${a5.id}/accept`, {}, drivers[0].tok);
void o1;
await call('POST', '/shop/tickets', { category: 'delivery_delay', subject: 'التوصيل تعطل', description: 'الطلب لي فات وصل متأخر بساعة' }, customers[1].tok);
await q(`update tickets set created_at = now() - interval '30 hours'`);
// stock in two warehouses: some items under their minimum
const wh1 = await call('POST', '/admin/inventory/warehouses', { code: 'ALG-C', name: 'Dépôt central Alger' }, ceo);
const wh2 = await call('POST', '/admin/inventory/warehouses', { code: 'ORN', name: 'Dépôt Oran' }, ceo);
for (const [sku, name, unit, qty1, qty2, min] of [['EMB-01', 'Sacs isothermes', 'u', 12, 40, 30], ['EMB-02', 'Boîtes pizza 33 cm', 'u', 260, 80, 100], ['CAS-01', 'Casques livreur', 'u', 3, 6, 5], ['GIL-01', 'Gilets réfléchissants', 'u', 45, 20, 10]]) {
  const it = await call('POST', '/admin/inventory/items', { sku, name, unit }, ceo);
  await call('PUT', `/admin/inventory/items/${it.id}/levels`, { warehouseId: wh1.id, min }, ceo); await call('PUT', `/admin/inventory/items/${it.id}/levels`, { warehouseId: wh2.id, min: Math.round(min / 2) }, ceo);
  await call('POST', '/admin/inventory/receipts', { warehouseId: wh1.id, itemId: it.id, qty: qty1, unitCost: 350, reason: 'Opening stock' }, ceo); await call('POST', '/admin/inventory/receipts', { warehouseId: wh2.id, itemId: it.id, qty: qty2, unitCost: 350, reason: 'Opening stock' }, ceo);
}
console.log('DEMO READY on http://127.0.0.1:3000 — sign in: demo@missoublin.dz / ' + PW + ' (shop1@demo.dz, 0662000200, 0555000010 too)');
