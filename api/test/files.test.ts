import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { cleanName, sniff } from '../src/modules/files/files.service';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const login = async (id: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: id, password: pw })).body.accessToken as string;
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b),
  upload: (q: Record<string, string>, data: Buffer) => http().post(`/v1/files?${new URLSearchParams(q)}`).set('Authorization', `Bearer ${tok}`).set('Content-Type', 'application/octet-stream').send(data),
});
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake png body')]);
const PDF = Buffer.from('%PDF-1.4\nlicence scan\n%%EOF');
let ceo: string, driver: { id: string; tok: string }, other: { id: string; tok: string }, merchant: { id: string; tok: string; product: string }, dispatcher: string, hr: string, customer: string;

beforeAll(async () => {
  t = await setup(); ceo = await login('ceo@test.dz');
  const d = await http().post('/v1/driver/register').send({ fullName: 'Driver One', phone: '0662000001', password: PW, vehicleType: 'motorcycle' }); driver = { id: d.body.id, tok: await login('0662000001') };
  const d2 = await http().post('/v1/driver/register').send({ fullName: 'Driver Two', phone: '0662000002', password: PW, vehicleType: 'car' }); other = { id: d2.body.id, tok: await login('0662000002') };
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  const m = await http().post('/v1/merchant/register').send({ businessName: 'm1', ownerName: 'Owner', email: 'm1@m.dz', phone: '0661000001', password: PW, categoryCode: 'restaurants' }); const mt = await login('m1@m.dz');
  await as(ceo).post(`/v1/admin/merchants/${m.body.id}/decision`, { status: 'approved', reason: 'ok ok', commissionRate: 10 });
  merchant = { id: m.body.id, tok: mt, product: (await as(mt).post('/v1/merchant/products', { name: 'Pizza', basePrice: 600 })).body.id };
  await seedUser(t.db, t.boot, 'disp@test.dz', 'dispatcher'); dispatcher = await login('disp@test.dz');
  await seedUser(t.db, t.boot, 'hr@test.dz', 'hr'); hr = await login('hr@test.dz');
  const phone = '0557000001';
  await http().post('/v1/shop/register').send({ phone, fullName: 'Cust', password: 'secret-pass' });
  await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.sent.at(-1)!.text.match(/\d{6}/)![0] }); customer = await login(phone, 'secret-pass');
});
afterAll(async () => { await t.app.close(); });

describe('what is accepted', () => {
  it('recognises files by their first bytes and keeps only a safe display name', () => {
    expect(sniff(PNG)).toBe('image/png'); expect(sniff(PDF)).toBe('application/pdf'); expect(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniff(Buffer.from('<svg onload=alert(1)>'))).toBeNull(); expect(sniff(Buffer.from('<html>'))).toBeNull();
    expect(cleanName('../../etc/passwd', 'application/pdf')).toBe('passwd.pdf'); expect(cleanName('رخصة <b>.exe', 'image/png')).toBe('رخصة b.png'); expect(cleanName('', 'image/jpeg')).toBe('file.jpg');
  });
  it('refuses empty, too large, unknown and disguised files, and a missing label', async () => {
    const q = { purpose: 'driver_document', entityId: driver.id, label: 'Licence' };
    expect((await as(driver.tok).upload(q, Buffer.alloc(0))).body.code).toBe('file_empty');
    expect((await as(driver.tok).upload(q, Buffer.from('<html><script>x</script>'))).body.code).toBe('file_type_not_allowed');
    expect((await as(driver.tok).upload({ ...q, label: '' }, PDF)).body.code).toBe('file_label_required');
    expect((await as(driver.tok).upload({ ...q, purpose: 'anything' }, PDF)).body.code).toBe('invalid_file_purpose');
    const big = await as(driver.tok).upload(q, Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)])); expect(big.status).toBe(413); expect(big.body.code).toBe('file_too_large');
    expect((await as(merchant.tok).upload({ purpose: 'product_image', entityId: merchant.product, label: 'Photo' }, PDF)).body.code).toBe('file_type_not_allowed'); // pictures only
  });
});

describe('driver documents', () => {
  let fileId: string;
  it('the driver uploads their own; the bytes are stored encrypted with a checksum', async () => {
    const r = await as(driver.tok).upload({ purpose: 'driver_document', entityId: driver.id, label: 'Permis de conduire', name: 'permis.pdf' }, PDF);
    expect(r.status).toBe(201); expect(r.body).toMatchObject({ mime: 'application/pdf', filename: 'permis.pdf', size_bytes: PDF.length }); fileId = r.body.id;
    const row = (await t.db.query('select storage_key, sha256 from files where id=$1', [fileId])).rows[0];
    const stored = t.files.files.get(row.storage_key)!;
    expect(stored.includes(Buffer.from('licence scan'))).toBe(false); expect(stored.subarray(0, 4).toString()).toBe('MSB1');
  });
  it('another driver, a customer and staff without the permission cannot see or add them', async () => {
    expect((await as(other.tok).get(`/v1/files?purpose=driver_document&entityId=${driver.id}`)).body.code).toBe('file_access_denied');
    expect((await as(other.tok).get(`/v1/files/${fileId}/content`)).status).toBe(403);
    expect((await as(other.tok).upload({ purpose: 'driver_document', entityId: driver.id, label: 'Fake' }, PDF)).status).toBe(403);
    expect((await as(customer).get(`/v1/files/${fileId}/content`)).status).toBe(403);
    expect((await as(hr).get(`/v1/files/${fileId}/content`)).status).toBe(403);
    expect((await http().get(`/v1/files/${fileId}/content`)).status).toBe(401);
  });
  it('staff who review drivers read it (as a download, never as a page) and the viewing is recorded; only a decider may add one', async () => {
    const r = await as(dispatcher).get(`/v1/files/${fileId}/content`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(r.status).toBe(200); expect(Buffer.compare(r.body, PDF)).toBe(0);
    expect(r.headers['content-type']).toBe('application/pdf'); expect(r.headers['content-disposition']).toMatch(/^attachment/);
    expect(r.headers['x-content-type-options']).toBe('nosniff'); expect(r.headers['content-security-policy']).toContain('sandbox'); expect(r.headers['cache-control']).toContain('no-store');
    expect((await t.db.query(`select 1 from audit_events where action='file.viewed' and entity_id=$1`, [driver.id])).rowCount).toBe(1);
    expect((await as(dispatcher).upload({ purpose: 'driver_document', entityId: driver.id, label: 'Scan' }, PDF)).status).toBe(403);
    expect((await as(ceo).upload({ purpose: 'driver_document', entityId: driver.id, label: 'Carte grise' }, PNG)).status).toBe(201);
  });
  it('a file is retired with a reason, never deleted or changed, and stays listed as retired', async () => {
    expect((await as(driver.tok).post(`/v1/files/${fileId}/retire`, { reason: 'Expired licence' })).body).toEqual({ id: fileId, retired: true });
    expect((await as(driver.tok).post(`/v1/files/${fileId}/retire`, { reason: 'Again please' })).body.code).toBe('file_already_retired');
    await expect(t.db.query('delete from files where id=$1', [fileId])).rejects.toThrow(/append-only/);
    await expect(t.db.query(`update files set label='x' where id=$1`, [fileId])).rejects.toThrow(/append-only/);
    const list = (await as(driver.tok).get(`/v1/files?purpose=driver_document&entityId=${driver.id}`)).body;
    expect(list.find((f: any) => f.id === fileId).retire_reason).toBe('Expired licence'); expect(list[0]).not.toHaveProperty('storage_key');
  });
});

describe('merchant documents and product pictures', () => {
  it('a merchant manages its own; product pictures are public without sign-in, other files are not', async () => {
    const doc = await as(merchant.tok).upload({ purpose: 'merchant_document', entityId: merchant.id, label: 'Registre du commerce' }, PDF); expect(doc.status).toBe(201);
    const img = await as(merchant.tok).upload({ purpose: 'product_image', entityId: merchant.product, label: 'Pizza' }, PNG); expect(img.status).toBe(201);
    const pub = await http().get(`/v1/public/images/${img.body.id}`);
    expect((await as(customer).get(`/v1/shop/merchants/${merchant.id}/products`)).body[0].image_id).toBe(img.body.id); // the shop shows the newest picture
    expect(pub.status).toBe(200); expect(pub.headers['content-type']).toBe('image/png'); expect(pub.headers['content-disposition']).toMatch(/^inline/);
    expect((await http().get(`/v1/public/images/${doc.body.id}`)).status).toBe(404); // a legal document is never public
    expect((await as(customer).get(`/v1/files?purpose=product_image&entityId=${merchant.product}`)).status).toBe(200);
    expect((await as(customer).get(`/v1/files?purpose=merchant_document&entityId=${merchant.id}`)).status).toBe(403);
    expect((await as(driver.tok).upload({ purpose: 'product_image', entityId: merchant.product, label: 'x y' }, PNG)).status).toBe(403);
    await as(merchant.tok).post(`/v1/files/${img.body.id}/retire`, { reason: 'New photo' });
    expect((await http().get(`/v1/public/images/${img.body.id}`)).status).toBe(404);
    expect((await as(customer).get(`/v1/shop/merchants/${merchant.id}/products`)).body[0].image_id).toBeNull();
  });
});

describe('staff records', () => {
  it('contract scans follow the contract rules, including confidentiality', async () => {
    await seedUser(t.db, t.boot, 'cm@test.dz', 'contract_manager'); const cm = await login('cm@test.dz');
    const c = (await as(cm).post('/v1/admin/contracts', { title: 'Bail', kind: 'lease', counterparty: 'SCI', startDate: '2026-01-01', summary: 'Bail du dépôt', confidential: true })).body.id;
    expect((await as(cm).upload({ purpose: 'contract_document', entityId: c, label: 'Contrat signé' }, PDF)).status).toBe(201);
    await seedUser(t.db, t.boot, 'cm2@test.dz', 'contract_manager'); const cm2 = await login('cm2@test.dz');
    expect((await as(cm2).get(`/v1/files?purpose=contract_document&entityId=${c}`)).status).toBe(404); // a confidential contract does not exist for them
    expect((await as(hr).upload({ purpose: 'contract_document', entityId: c, label: 'x y' }, PDF)).status).toBe(403);
  });
  it('a CV needs recruitment access; an employee sees their own documents but not others\'', async () => {
    await seedUser(t.db, t.boot, 'hrm@test.dz', 'hr_manager'); const hrm = await login('hrm@test.dz');
    const cand = (await as(hrm).post('/v1/admin/hr/candidates', { fullName: 'Karim' })).body.id;
    expect((await as(hrm).upload({ purpose: 'candidate_cv', entityId: cand, label: 'CV' }, PDF)).status).toBe(201);
    expect((await as(hr).get(`/v1/files?purpose=candidate_cv&entityId=${cand}`)).status).toBe(403);
    const self = await seedUser(t.db, t.boot, 'emp@test.dz'); const empTok = await login('emp@test.dz');
    const e1 = (await as(hrm).post('/v1/admin/hr/employees', { fullName: 'Emp', hireDate: '2026-01-05', userId: self })).body.id;
    const e2 = (await as(hrm).post('/v1/admin/hr/employees', { fullName: 'Other', hireDate: '2026-01-05' })).body.id;
    for (const e of [e1, e2]) expect((await as(hrm).upload({ purpose: 'employee_document', entityId: e, label: 'Pièce d\'identité' }, PNG)).status).toBe(201);
    expect((await as(empTok).get(`/v1/files?purpose=employee_document&entityId=${e1}`)).body).toHaveLength(1);
    expect((await as(empTok).get(`/v1/files?purpose=employee_document&entityId=${e2}`)).status).toBe(403);
    expect((await as(empTok).upload({ purpose: 'employee_document', entityId: e1, label: 'Mine' }, PNG)).status).toBe(403);
  });
});

describe('ticket attachments', () => {
  let ticket: string, agent: string, otherCustomer: string;
  beforeAll(async () => {
    const r = await as(customer).post('/v1/shop/tickets', { category: 'damaged_goods', subject: 'Broken jar', description: 'The jar arrived broken, photo attached' }); expect(r.status).toBe(201); ticket = r.body.id;
    await seedUser(t.db, t.boot, 'agent@test.dz', 'support_agent'); agent = await login('agent@test.dz');
    const phone = '0557000002'; await http().post('/v1/shop/register').send({ phone, fullName: 'Other', password: 'secret-pass' });
    await http().post('/v1/shop/phone/verify').send({ phone, code: t.sms.sent.at(-1)!.text.match(/\d{6}/)![0] }); otherCustomer = await login(phone, 'secret-pass');
  });
  it('the customer attaches a photo to their own ticket; support reads it (recorded); nobody else can', async () => {
    const up = await as(customer).upload({ purpose: 'ticket_attachment', entityId: ticket, label: 'Photo of the jar' }, PNG); expect(up.status).toBe(201);
    expect((await as(customer).get(`/v1/files?purpose=ticket_attachment&entityId=${ticket}`)).body.map((f: any) => f.label)).toEqual(['Photo of the jar']);
    expect((await as(agent).get(`/v1/files/${up.body.id}/content`)).status).toBe(200);
    expect((await t.db.query(`select 1 from audit_events where action='file.viewed' and entity_id=$1`, [ticket])).rowCount).toBe(1);
    expect((await as(agent).upload({ purpose: 'ticket_attachment', entityId: ticket, label: 'Courier note' }, PDF)).status).toBe(201);
    expect((await as(otherCustomer).get(`/v1/files/${up.body.id}/content`)).status).toBe(403);
    expect((await as(otherCustomer).upload({ purpose: 'ticket_attachment', entityId: ticket, label: 'Not mine' }, PNG)).status).toBe(403);
    expect((await as(hr).get(`/v1/files/${up.body.id}/content`)).status).toBe(403);         // staff without support access
    expect((await as(merchant.tok).get(`/v1/files/${up.body.id}/content`)).status).toBe(403);
    expect((await as(dispatcher).upload({ purpose: 'ticket_attachment', entityId: ticket, label: 'A photo' }, PNG)).status).toBe(403);
  });
  it('a closed ticket takes no more attachments, and an unknown ticket is "not found"', async () => {
    await t.db.query(`update tickets set status='closed' where id=$1`, [ticket]);
    const r = await as(customer).upload({ purpose: 'ticket_attachment', entityId: ticket, label: 'Late photo' }, PNG); expect(r.status).toBe(409); expect(r.body.code).toBe('ticket_closed');
    expect((await as(customer).get(`/v1/files?purpose=ticket_attachment&entityId=${ticket}`)).status).toBe(200);   // still readable
    expect((await as(customer).upload({ purpose: 'ticket_attachment', entityId: '00000000-0000-4000-8000-000000000009', label: 'A photo' }, PNG)).body.code).toBe('file_target_not_found');
  });
});
