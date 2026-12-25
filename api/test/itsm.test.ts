import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

// Service targets and all numbers below are TEST FIXTURES, not recommended targets.
let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const decide = (tok: string, id: string, decision = 'approved') => as(tok).post(`/v1/approvals/${id}/decision`, { decision, comment: 'ok' });
const IT = '/v1/admin/it';
const U: Record<string, { id: string; tok: string }> = {};
const hrs = (n: number) => new Date(Date.now() + n * 3600000).toISOString();
const mins = (iso: string, n: number) => new Date(new Date(iso).getTime() + n * 60000).getTime();

beforeAll(async () => {
  t = await setup();
  const mk = async (n: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, `${n}@test.dz`); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); U[n] = { id, tok: await login(`${n}@test.dz`) }; };
  await mk('agent', ['it_agent']); await mk('agent2', ['it_agent']); await mk('admin', ['it_admin']); await mk('appr', ['it_change_approver']); await mk('appr2', ['it_change_approver']); await mk('admin2', ['it_admin']); await mk('both', ['it_admin', 'it_change_approver']);
  await mk('staff', []); await mk('staff2', []);
});
afterAll(async () => { await t.app.close(); });

const ticket = (who = 'staff', o: object = {}) => as(U[who].tok).post(`${IT}/tickets`, { kind: 'incident', title: 'Printer offline', description: 'The kitchen printer shows offline since morning.', category: 'hardware', ...o });
const row = async (id: string) => (await t.db.query('select * from it_tickets where id=$1', [id])).rows[0];

describe('service targets', () => {
  it('start empty: a ticket then has no deadline and says so; targets need the right permission and sensible numbers', async () => {
    expect((await as(U.agent.tok).get(`${IT}/targets`)).body.every((x: any) => x.resolve_minutes === null)).toBe(true);
    const c = await ticket(); expect(c.status).toBe(201); expect(c.body).toMatchObject({ hasTarget: false, resolveDue: null, responseDue: null });
    expect((await as(U.agent.tok).get(`${IT}/tickets/summary`)).body.without_target).toBeGreaterThanOrEqual(1);
    expect((await as(U.agent.tok).post(`${IT}/targets`, { priority: 'high', responseMinutes: 30, resolveMinutes: 240 })).status).toBe(403);
    expect((await as(U.admin.tok).post(`${IT}/targets`, { priority: 'high', responseMinutes: 60, resolveMinutes: 30 })).body.code).toBe('sla_invalid');
    expect((await as(U.admin.tok).post(`${IT}/targets`, { priority: 'medium', responseMinutes: 60, resolveMinutes: 480 })).status).toBe(200);
    expect((await as(U.admin.tok).post(`${IT}/targets`, { priority: 'critical', responseMinutes: 15, resolveMinutes: 120 })).status).toBe(200);
    expect((await as(U.staff.tok).get(`${IT}/targets`)).status).toBe(403);
  });
  it('a new ticket gets deadlines from its priority target; earlier tickets are untouched', async () => {
    const before = (await row((await as(U.agent.tok).get(`${IT}/tickets`)).body.at(-1).id));
    expect(before.resolve_due).toBe(null);
    const c = await ticket('staff', { priority: 'medium' }); const r = await row(c.body.id);
    expect(new Date(r.resolve_due).getTime() - new Date(r.created_at).getTime()).toBe(480 * 60000);
    expect(new Date(r.response_due).getTime() - new Date(r.created_at).getTime()).toBe(60 * 60000);
    expect((await ticket('staff', { priority: 'low' })).body.hasTarget).toBe(false);   // no target for "low"
  });
});

describe('tickets', () => {
  let id: string;
  it('requesters see only their own tickets; agents see all; internal notes stay hidden from the requester', async () => {
    id = (await ticket('staff')).body.id; const other = (await ticket('staff2')).body.id;
    expect((await as(U.staff.tok).get(`${IT}/tickets`)).body.every((x: any) => x.requester_id === U.staff.id)).toBe(true);
    expect((await as(U.staff.tok).get(`${IT}/tickets/${other}`)).status).toBe(404);
    expect((await as(U.agent.tok).get(`${IT}/tickets/${other}`)).status).toBe(200);
    expect((await as(U.staff.tok).post(`${IT}/tickets/${id}/comments`, { body: 'secret note here', internal: true })).body.code).toBe('internal_note_agents_only');
    expect((await as(U.staff2.tok).post(`${IT}/tickets/${id}/comments`, { body: 'not my ticket' })).status).toBe(404);
    await as(U.agent.tok).post(`${IT}/tickets/${id}/comments`, { body: 'Checking the switch port', internal: true });
    expect((await as(U.staff.tok).get(`${IT}/tickets/${id}`)).body.timeline.map((e: any) => e.kind)).toEqual(['created']);
    expect((await as(U.agent.tok).get(`${IT}/tickets/${id}`)).body.timeline.map((e: any) => e.kind)).toEqual(['created', 'internal_note']);
    expect((await as(U.staff.tok).post(`${IT}/tickets/${id}/assign`, { assigneeId: U.agent.id })).status).toBe(403);
  });
  it('assignment goes to agents only; starting work records the first response; the full lifecycle runs to a closed, final ticket', async () => {
    expect((await as(U.agent.tok).post(`${IT}/tickets/${id}/assign`, { assigneeId: U.staff2.id })).body.code).toBe('it_assignee_not_agent');
    expect((await as(U.agent.tok).post(`${IT}/tickets/${id}/assign`, { assigneeId: U.agent2.id })).body).toMatchObject({ assigneeId: U.agent2.id });
    expect((await row(id)).status).toBe('assigned'); expect((await row(id)).first_response_at).toBe(null);
    expect((await t.db.query(`select 1 from notifications where user_id=$1 and kind='it_ticket_assigned'`, [U.agent2.id])).rowCount).toBe(1);
    expect((await as(U.agent2.tok).post(`${IT}/tickets/${id}/start`)).body.status).toBe('in_progress'); expect((await row(id)).first_response_at).not.toBe(null);
    expect((await as(U.agent2.tok).post(`${IT}/tickets/${id}/resolve`, { resolution: 'Reset the printer and updated its address.' })).body.status).toBe('resolved');
    expect((await t.db.query(`select 1 from notifications where user_id=$1 and kind='it_ticket_resolved'`, [U.staff.id])).rowCount).toBe(1);
    expect((await as(U.staff2.tok).post(`${IT}/tickets/${id}/reopen`, { reason: 'Still offline for me' })).status).toBe(403);
    expect((await as(U.staff.tok).post(`${IT}/tickets/${id}/reopen`, { reason: 'Still offline after lunch' })).body.status).toBe('in_progress');
    await as(U.agent2.tok).post(`${IT}/tickets/${id}/resolve`, { resolution: 'Replaced the network cable.' });
    expect((await as(U.staff.tok).post(`${IT}/tickets/${id}/close`)).body.status).toBe('closed');
    expect((await as(U.staff.tok).post(`${IT}/tickets/${id}/reopen`, { reason: 'After closing' })).body.code).toBe('it_ticket_not_resolved');
    expect((await as(U.staff.tok).post(`${IT}/tickets/${id}/comments`, { body: 'one more thing' })).body.code).toBe('ticket_final');
    expect((await as(U.agent.tok).post(`${IT}/tickets/${id}/priority`, { priority: 'high', reason: 'Escalating after closing' })).body.code).toBe('ticket_final');
    await expect(t.db.query(`update it_ticket_events set body='x' where ticket_id=$1`, [id])).rejects.toThrow();
    await expect(t.db.query(`delete from it_ticket_events where ticket_id=$1`, [id])).rejects.toThrow();
  });
  it('waiting for the requester stops the resolve clock: the time spent waiting is added to the deadline', async () => {
    const c = (await ticket('staff', { priority: 'medium' })).body.id; const r0 = await row(c);
    await as(U.agent.tok).post(`${IT}/tickets/${c}/start`);
    expect((await as(U.agent.tok).post(`${IT}/tickets/${c}/ask`, { question: 'Which printer model is it?' })).body.status).toBe('pending_requester');
    await t.db.query(`update it_tickets set pending_since = pending_since - interval '180 minutes' where id=$1`, [c]);   // pretend the requester took 3 hours
    expect((await as(U.agent.tok).post(`${IT}/tickets/${c}/comments`, { body: 'Still waiting for your answer' })).body.status).toBe('pending_requester'); // an agent reply does not resume it
    expect((await as(U.staff.tok).post(`${IT}/tickets/${c}/comments`, { body: 'It is the Epson TM-T20' })).body.status).toBe('in_progress');
    const r1 = await row(c); expect(r1.paused_minutes).toBeGreaterThanOrEqual(180); expect(r1.paused_minutes).toBeLessThanOrEqual(181);
    expect(new Date(r1.resolve_due).getTime() - new Date(r0.resolve_due).getTime()).toBe(r1.paused_minutes * 60000);
    expect(r1.pending_since).toBe(null);
  });
  it('breach flags: a late first response stays flagged; a ticket resolved in time is not flagged; the breached list finds them', async () => {
    const late = (await ticket('staff', { priority: 'medium' })).body.id; const ok = (await ticket('staff', { priority: 'medium' })).body.id;
    await t.db.query(`update it_tickets set response_due = now() - interval '10 minutes' where id=$1`, [late]);
    const l1 = (await as(U.agent.tok).get(`${IT}/tickets/${late}`)).body; expect(l1.response_breached).toBe(true);
    expect((await as(U.agent.tok).get(`${IT}/tickets?breached=true`)).body.map((x: any) => x.id)).toContain(late);
    await as(U.agent.tok).post(`${IT}/tickets/${late}/start`);
    expect((await as(U.agent.tok).get(`${IT}/tickets/${late}`)).body.response_breached).toBe(true);     // answered, but after the target
    await as(U.agent.tok).post(`${IT}/tickets/${ok}/start`); await as(U.agent.tok).post(`${IT}/tickets/${ok}/resolve`, { resolution: 'Fixed within the target.' });
    const g = (await as(U.agent.tok).get(`${IT}/tickets/${ok}`)).body; expect(g.response_breached).toBe(false); expect(g.resolve_breached).toBe(false);
    await t.db.query(`update it_tickets set resolve_due = now() - interval '5 minutes' where id=$1`, [late]);
    expect((await as(U.agent.tok).get(`${IT}/tickets/${late}`)).body.resolve_breached).toBe(true);
    const s = (await as(U.agent.tok).get(`${IT}/tickets/summary`)).body; expect(s.open_past_resolve_due).toBeGreaterThanOrEqual(1);
  });
  it('changing priority recomputes the deadlines from the creation time; an answered ticket keeps its response deadline', async () => {
    const c = (await ticket('staff', { priority: 'medium' })).body.id; const r0 = await row(c);
    const p = await as(U.agent.tok).post(`${IT}/tickets/${c}/priority`, { priority: 'critical', reason: 'Whole kitchen is down' });
    expect(new Date(p.body.resolveDue).getTime()).toBe(new Date(r0.created_at).getTime() + 120 * 60000);
    expect(new Date(p.body.responseDue).getTime()).toBe(new Date(r0.created_at).getTime() + 15 * 60000);
    await as(U.agent.tok).post(`${IT}/tickets/${c}/start`);
    const p2 = await as(U.agent.tok).post(`${IT}/tickets/${c}/priority`, { priority: 'medium', reason: 'Back to normal now' });
    expect(new Date(p2.body.responseDue).getTime()).toBe(new Date(r0.created_at).getTime() + 15 * 60000);   // unchanged after the first response
    expect(new Date((await row(c)).response_due).getTime()).toBe(new Date(r0.created_at).getTime() + 15 * 60000);   // stored value too, not only the reply
    expect((await as(U.staff.tok).post(`${IT}/tickets/${c}/priority`, { priority: 'low', reason: 'Requester downgrade' })).status).toBe(403);
  });
  it('a requester can cancel their own open ticket and nobody else can; cancelled tickets are final', async () => {
    const c = (await ticket('staff')).body.id;
    expect((await as(U.staff2.tok).post(`${IT}/tickets/${c}/cancel`, { reason: 'Not yours at all' })).status).toBe(403);
    expect((await as(U.staff.tok).post(`${IT}/tickets/${c}/cancel`, { reason: 'Solved it myself' })).body.status).toBe('cancelled');
    expect((await as(U.agent.tok).post(`${IT}/tickets/${c}/start`)).body.code).toBe('ticket_cannot_start');
  });
});

describe('IT changes', () => {
  const body = (o: object = {}) => ({ title: 'Upgrade the router firmware', description: 'Apply vendor firmware to the head office router.', kind: 'normal', riskLevel: 'medium', plan: 'Apply the update during the window and test.', rollbackPlan: 'Reinstall the saved previous firmware image.', windowStart: hrs(-1), windowEnd: hrs(2), ...o });
  const create = (o: object = {}) => as(U.admin.tok).post(`${IT}/changes`, body(o));
  const approve = async (id: string) => { const s = await as(U.admin.tok).post(`${IT}/changes/${id}/submit`); expect((await decide(U.appr.tok, s.body.approvalId)).body.status).toBe('approved'); };

  it('needs a rollback plan and a valid window; only change managers can request', async () => {
    expect((await create({ rollbackPlan: '' })).status).toBe(400);
    await expect(t.db.query(`insert into it_changes(company_id,change_no,title,description,kind,risk_level,plan,rollback_plan,window_start,window_end,requested_by) values ($1,'X','t','d','normal','low','p','   ',now(),now()+interval '1 hour',$2)`, [t.boot.companyId, U.admin.id])).rejects.toThrow(); // the database refuses a blank rollback plan too
    expect((await create({ windowEnd: hrs(-3) })).body.code).toBe('window_invalid');
    expect((await as(U.agent.tok).post(`${IT}/changes`, body())).status).toBe(403);
  });
  it('approved by someone else, started only inside the window, finished only by the person who started it', async () => {
    const id = (await create()).body.id;
    expect((await as(U.admin.tok).post(`${IT}/changes/${id}/start`)).body.code).toBe('change_not_approved');
    const s = await as(U.admin.tok).post(`${IT}/changes/${id}/submit`);
    expect((await decide(U.admin.tok, s.body.approvalId)).status).toBe(403);
    expect((await decide(U.appr.tok, s.body.approvalId)).body.status).toBe('approved');
    expect((await as(U.agent.tok).post(`${IT}/changes/${id}/start`)).status).toBe(403);
    expect((await as(U.admin.tok).post(`${IT}/changes/${id}/start`)).body.status).toBe('implementing');
    expect((await as(U.admin.tok).post(`${IT}/changes/${id}/finish`, { success: true, note: 'x' })).status).toBe(400);
    expect((await as(U.admin2.tok).post(`${IT}/changes/${id}/finish`, { success: true, note: 'Finished by someone else' })).body.code).toBe('not_the_implementer');
    expect((await as(U.admin.tok).post(`${IT}/changes/${id}/finish`, { success: true, note: 'Firmware updated, all links up.' })).body).toMatchObject({ status: 'completed', reviewRequired: false });
    expect((await as(U.admin.tok).post(`${IT}/changes/${id}/review`, { note: 'Not needed' })).status).toBe(403);
    expect((await as(U.appr.tok).post(`${IT}/changes/${id}/review`, { note: 'Not an emergency' })).body.code).toBe('review_only_emergency');
  });
  it('the window is enforced both ways, and a rejected or failed change stays on record', async () => {
    const future = (await create({ windowStart: hrs(2), windowEnd: hrs(4) })).body.id; await approve(future);
    expect((await as(U.admin.tok).post(`${IT}/changes/${future}/start`)).body.code).toBe('change_window_not_open');
    expect((await as(U.admin.tok).post(`${IT}/changes/${future}/cancel`, { reason: 'Postponed to next month' })).body.status).toBe('cancelled');
    const past = (await create({ windowStart: hrs(-5), windowEnd: hrs(-3) })).body.id; await approve(past);
    expect((await as(U.admin.tok).post(`${IT}/changes/${past}/start`)).body.code).toBe('change_window_closed');
    const rej = (await create()).body.id; const s = await as(U.admin.tok).post(`${IT}/changes/${rej}/submit`);
    expect((await decide(U.appr.tok, s.body.approvalId, 'rejected')).body.status).toBe('rejected');
    expect((await as(U.admin.tok).post(`${IT}/changes/${rej}/start`)).body.code).toBe('change_not_approved');
    const bad = (await create()).body.id; await approve(bad); await as(U.admin.tok).post(`${IT}/changes/${bad}/start`);
    expect((await as(U.admin.tok).post(`${IT}/changes/${bad}/cancel`, { reason: 'Too late to cancel now' })).body.code).toBe('change_locked');
    expect((await as(U.admin.tok).post(`${IT}/changes/${bad}/finish`, { success: false, note: 'Rolled back, router unstable' })).body.status).toBe('failed');
    expect((await as(U.agent.tok).get(`${IT}/changes?status=failed`)).body.map((x: any) => x.id)).toContain(bad);
  });
  it('an emergency change must be reviewed afterwards by someone who neither requested nor implemented it', async () => {
    const id = (await as(U.both.tok).post(`${IT}/changes`, body({ kind: 'emergency', riskLevel: 'high' }))).body.id;
    const s = await as(U.both.tok).post(`${IT}/changes/${id}/submit`);
    expect((await decide(U.both.tok, s.body.approvalId)).body.code).toBe('separation_of_duties');
    await decide(U.appr.tok, s.body.approvalId); await as(U.both.tok).post(`${IT}/changes/${id}/start`);
    expect((await as(U.both.tok).post(`${IT}/changes/${id}/review`, { note: 'Too early' })).status).toBe(409);
    expect((await as(U.both.tok).post(`${IT}/changes/${id}/finish`, { success: true, note: 'Restored service by patching.' })).body.reviewRequired).toBe(true);
    expect((await as(U.agent.tok).get(`${IT}/changes/reviews-due`)).body.map((x: any) => x.id)).toContain(id);
    expect((await as(U.both.tok).post(`${IT}/changes/${id}/review`, { note: 'Reviewing my own work' })).body.code).toBe('separation_of_duties');   // holds the approve permission, but did the work
    expect((await as(U.appr.tok).post(`${IT}/changes/${id}/review`, { note: 'Patch was justified; add monitoring.' })).body.reviewed).toBe(true);
    expect((await as(U.appr2.tok).post(`${IT}/changes/${id}/review`, { note: 'Second review attempt' })).body.code).toBe('change_already_reviewed');
    expect((await as(U.agent.tok).get(`${IT}/changes/reviews-due`)).body.map((x: any) => x.id)).not.toContain(id);
  });
  it('tickets can be linked to a change; actions are audited', async () => {
    const chg = (await create()).body.id; const tk = (await ticket('staff')).body.id;
    expect((await as(U.agent.tok).post(`${IT}/tickets/${tk}/link-change`, { changeId: chg })).body.changeId).toBe(chg);
    expect((await as(U.agent.tok).get(`${IT}/changes/${chg}`)).body.tickets.map((x: any) => x.id)).toEqual([tk]);
    for (const a of ['it.ticket_created', 'it.sla_set', 'it.change_created', 'it.change_started', 'it.change_completed', 'it.change_failed', 'it.change_reviewed', 'it.change_cancelled'])
      expect(Number((await t.db.query('select count(*)::int as n from audit_events where action=$1', [a])).rows[0].n), a).toBeGreaterThan(0);
  });
});
