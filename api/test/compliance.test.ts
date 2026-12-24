import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { addMonths } from '../src/modules/corporate/compliance.service';
import { COMPLIANCE_EXAMPLES } from '../src/modules/corporate/compliance-examples';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const K = '/v1/admin/compliance';
let co: string, lc: string, lc2: string, both: string, none: string, coId: string;

beforeAll(async () => {
  t = await setup();
  const mk = async (email: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, email); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); return { id, tok: await login(email) }; };
  const a = await mk('co@test.dz', ['compliance_officer']); co = a.tok; coId = a.id;
  lc = (await mk('lc@test.dz', ['legal_counsel'])).tok; lc2 = (await mk('lc2@test.dz', ['legal_counsel'])).tok;
  both = (await mk('both@test.dz', ['compliance_officer', 'legal_counsel'])).tok; none = (await mk('none@test.dz', [])).tok;
});
afterAll(async () => { await t.app.close(); });

describe('example library', () => {
  it('states no deadline, rate or penalty, and every cited law carries its title and date; nothing is marked verified', () => {
    for (const e of COMPLIANCE_EXAMPLES) {
      const text = JSON.stringify(e);
      expect(text, e.key).not.toMatch(/\d+\s?%|DZD|DA\b|jours? avant|before the \d|\bpenalt|amende|عقوبة|غرامة/i);
      if (e.suggestedRef) expect(e.suggestedRef, e.key).toMatch(/n° \d{2}-\d{2} du .*\d{4}/);
    }
    expect(new Set(COMPLIANCE_EXAMPLES.map(e => e.key)).size).toBe(COMPLIANCE_EXAMPLES.length);
  });
  it('lists examples in the user language with an "example only" notice; none is imported yet', async () => {
    const ex = (await as(co).get(`${K}/examples`)).body; expect(ex.length).toBe(COMPLIANCE_EXAMPLES.length);
    expect(ex.every((e: any) => e.imported === false && /not legal advice/i.test(e.notice))).toBe(true);
    expect((await as(none).get(`${K}/examples`)).status).toBe(403);
  });
  it('importing creates UNVERIFIED drafts; a second import of the same example is refused', async () => {
    const r = await as(co).post(`${K}/examples/import`, { keys: ['personal_data_protection', 'periodic_tax_return', 'fleet_vehicle_insurance'] });
    expect(r.status).toBe(200); expect(r.body.imported.length).toBe(3); expect(r.body.verified).toBe(false);
    const rows = (await t.db.query(`select status, verified, source_ref, suggested_ref, origin from compliance_obligations where origin='example'`)).rows;
    expect(rows.every((x: any) => x.status === 'draft' && x.verified === false && x.source_ref === null && x.origin === 'example')).toBe(true);
    expect(rows.some((x: any) => /18-07/.test(x.suggested_ref ?? ''))).toBe(true);
    expect((await as(co).post(`${K}/examples/import`, { keys: ['personal_data_protection'] })).body.code).toBe('example_already_imported');
    expect((await as(co).post(`${K}/examples/import`, { keys: ['made_up'] })).body.code).toBe('example_not_found');
    expect((await as(co).get(`${K}/examples`)).body.filter((e: any) => e.imported).length).toBe(3);
    expect((await as(lc).post(`${K}/examples/import`, { keys: ['commercial_register'] })).status).toBe(403);
  });
});

describe('verification gate', () => {
  let id: string;
  it('an unverified draft cannot be active: not by the API and not by the database', async () => {
    const o = await as(co).post(K, { title: 'Annual licence check', category: 'other', frequency: 'yearly', nextDueOn: day(60) }); id = o.body.id; expect(o.body.status).toBe('draft');
    expect((await as(co).post(`${K}/${id}/complete`, { filedOn: day(-1), reference: 'R-1' })).body.code).toBe('obligation_not_active');
    await expect(t.db.query(`update compliance_obligations set status='active' where id=$1`, [id])).rejects.toThrow();
    await expect(t.db.query(`update compliance_obligations set status='active', verified=true, verified_by=$2, source_ref='  ' where id=$1`, [id, coId])).rejects.toThrow();
  });
  it('verification needs the permission, a different person, a written source and a due date for periodic duties', async () => {
    expect((await as(co).post(`${K}/${id}/verify`, { sourceRef: 'Some text art. 1', note: 'Checked the text' })).status).toBe(403);
    expect((await as(both).post(`${K}/${id}/verify`, { sourceRef: 'Some text art. 1', note: 'Checked the text' })).status).toBe(200); // different person from the creator: allowed
    const mine = await as(both).post(K, { title: 'My own entry', category: 'other', frequency: 'on_event' });
    expect((await as(both).post(`${K}/${mine.body.id}/verify`, { sourceRef: 'Text 1', note: 'Self check here' })).body.code).toBe('separation_of_duties');
    expect((await as(lc).post(`${K}/${mine.body.id}/verify`, { note: 'Reviewed carefully' })).body.code).toBe('source_ref_required');
    expect((await as(lc).post(`${K}/${mine.body.id}/verify`, { sourceRef: 'Text 1', note: 'ok' })).status).toBe(400);
    const noDue = await as(co).post(K, { title: 'Periodic duty no date', category: 'tax', frequency: 'monthly' });
    expect((await as(lc).post(`${K}/${noDue.body.id}/verify`, { sourceRef: 'Text 2', note: 'Reviewed carefully' })).body.code).toBe('next_due_required');
    expect((await as(lc).post(`${K}/${mine.body.id}/verify`, { sourceRef: 'Text 1', note: 'Reviewed carefully' })).body.status).toBe('active');
  });
  it('the reviewer cannot be the last person who edited it; editing what it SAYS withdraws verification, editing owner or date does not', async () => {
    const o = (await as(co).post(K, { title: 'Insurance renewals', category: 'transport', frequency: 'yearly', nextDueOn: day(90) })).body.id;
    await as(both).post(`${K}/${o}/update`, { sourceRef: 'Ordinance text' });                       // `both` edits last
    expect((await as(both).post(`${K}/${o}/verify`, { note: 'Reviewed carefully' })).body.code).toBe('separation_of_duties');
    expect((await as(lc).post(`${K}/${o}/verify`, { note: 'Reviewed carefully' })).body).toEqual({ id: o, status: 'active' });
    const v = (await as(lc).get(`${K}/${o}`)).body; expect(v).toMatchObject({ status: 'active', verified: true, source_ref: 'Ordinance text' });
    expect((await as(co).post(`${K}/${o}/update`, { nextDueOn: day(120) })).body).toMatchObject({ status: 'active', reverificationRequired: false });
    expect((await as(co).post(`${K}/${o}/update`, { ownerId: coId })).body.reverificationRequired).toBe(false);
    const back = await as(co).post(`${K}/${o}/update`, { frequency: 'monthly' });
    expect(back.body).toMatchObject({ status: 'draft', reverificationRequired: true });
    expect((await as(lc).get(`${K}/${o}`)).body).toMatchObject({ status: 'draft', verified: false });
    expect((await as(co).post(`${K}/${o}/update`, {})).body.code).toBe('nothing_to_update');
  });
  it('an obligation with no owner or an unknown owner is refused', async () => {
    expect((await as(co).post(K, { title: 'Bad owner', category: 'other', frequency: 'once', ownerId: '00000000-0000-4000-8000-000000000000' })).body.code).toBe('owner_invalid');
  });
});

describe('filings and due dates', () => {
  const activeOb = async (o: object) => { const c = (await as(co).post(K, { title: 'Duty', category: 'other', frequency: 'monthly', nextDueOn: day(10), ...o })).body.id; await as(lc).post(`${K}/${c}/verify`, { sourceRef: 'Official text ref', note: 'Reviewed carefully' }); return c as string; };
  it('calendar arithmetic keeps month ends (31 Jan + 1 month = end of Feb)', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28'); expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2025-11-15', 3)).toBe('2026-02-15'); expect(addMonths('2025-03-10', 12)).toBe('2026-03-10');
  });
  it('recording a filing keeps immutable evidence and moves the due date by the frequency step', async () => {
    const id = await activeOb({ nextDueOn: '2030-01-31' });
    expect((await as(co).post(`${K}/${id}/complete`, { filedOn: day(1), reference: 'R-9' })).body.code).toBe('filed_in_future');
    const r = await as(co).post(`${K}/${id}/complete`, { filedOn: day(-1), reference: 'RCPT-1001', note: 'Filed online' }); expect(r.body).toEqual({ id, status: 'active', nextDueOn: '2030-02-28' });
    const g = (await as(co).get(`${K}/${id}`)).body; expect(g.evidence.length).toBe(1); expect(g.evidence[0]).toMatchObject({ reference: 'RCPT-1001', due_on: '2030-01-31' });
    await expect(t.db.query(`update compliance_evidence set reference='x' where obligation_id=$1`, [id])).rejects.toThrow();
    await expect(t.db.query(`delete from compliance_evidence where obligation_id=$1`, [id])).rejects.toThrow();
    expect((await as(none).post(`${K}/${id}/complete`, { filedOn: day(-1), reference: 'R-2' })).status).toBe(403);
  });
  it('a one-off duty retires when done; a custom one needs the next date from the person; an event-driven one has none', async () => {
    const once = await activeOb({ frequency: 'once' }); expect((await as(co).post(`${K}/${once}/complete`, { filedOn: day(-1), reference: 'DONE-1' })).body).toMatchObject({ status: 'retired', nextDueOn: null });
    const custom = await activeOb({ frequency: 'custom' }); expect((await as(co).post(`${K}/${custom}/complete`, { filedOn: day(-1), reference: 'C-1' })).body.code).toBe('next_due_required');
    expect((await as(co).post(`${K}/${custom}/complete`, { filedOn: day(-1), reference: 'C-1', nextDueOn: day(200) })).body.nextDueOn).toBe(day(200));
    const ev = await activeOb({ frequency: 'on_event', nextDueOn: undefined }); expect((await as(co).post(`${K}/${ev}/complete`, { filedOn: day(-1), reference: 'E-1' })).body.nextDueOn).toBe(null);
  });
  it('overdue and due-soon duties are flagged, summarised, and notified once a day to the owner; unverified drafts are never chased', async () => {
    const late = await activeOb({ title: 'Late duty', nextDueOn: day(-3) }); const soon = await activeOb({ title: 'Soon duty', nextDueOn: day(5) }); const far = await activeOb({ title: 'Far duty', nextDueOn: day(200) });
    await as(co).post(K, { title: 'Draft only, overdue date', category: 'other', frequency: 'monthly', nextDueOn: day(-30) });
    const od = (await as(co).get(`${K}?overdue=true`)).body.map((x: any) => x.id); expect(od).toContain(late); expect(od).not.toContain(soon);
    const s = (await as(co).get(`${K}/summary`)).body; expect(s.overdue).toBeGreaterThanOrEqual(1); expect(s.due_soon).toBeGreaterThanOrEqual(1); expect(s.unverified_drafts).toBeGreaterThanOrEqual(1);
    const before = Number((await t.db.query('select count(*)::int as n from notifications where user_id=$1', [coId])).rows[0].n);
    const first = (await as(co).post(`${K}/due-check`)).body.notified; expect(first).toBeGreaterThanOrEqual(2);
    expect((await as(co).post(`${K}/due-check`)).body.notified).toBe(0);
    const kinds = (await t.db.query(`select kind, params->>'title' as title from notifications where user_id=$1 order by created_at`, [coId])).rows.slice(before);
    expect(kinds).toContainEqual({ kind: 'obligation_overdue', title: 'Late duty' }); expect(kinds).toContainEqual({ kind: 'obligation_due', title: 'Soon duty' });
    expect(kinds.some((k: any) => k.title === 'Far duty' || /Draft only/.test(k.title))).toBe(false); void far;
  });
  it('only a draft can be verified: an active or retired obligation cannot be re-verified to reset its record', async () => {
    const id = await activeOb({});
    expect((await as(both).post(`${K}/${id}/verify`, { sourceRef: 'Other text', note: 'Verify again please' })).body.code).toBe('obligation_not_draft');
    expect((await as(lc).get(`${K}/${id}`)).body.source_ref).toBe('Official text ref');
  });
  it('retiring needs a reason and ends the duty; a retired one cannot be edited', async () => {
    const id = await activeOb({});
    expect((await as(co).post(`${K}/${id}/retire`, { reason: 'ok' })).status).toBe(400);
    expect((await as(co).post(`${K}/${id}/retire`, { reason: 'No longer applies to us' })).body.status).toBe('retired');
    expect((await as(co).post(`${K}/${id}/update`, { title: 'New title here' })).body.code).toBe('obligation_retired');
  });
  it('actions are audited', async () => {
    for (const a of ['compliance.example_imported', 'compliance.verified', 'compliance.reverification_required', 'compliance.cycle_completed', 'compliance.retired'])
      expect(Number((await t.db.query('select count(*)::int as n from audit_events where action=$1', [a])).rows[0].n), a).toBeGreaterThan(0);
  });
});
