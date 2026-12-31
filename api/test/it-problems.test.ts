import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const as = (tok: string) => ({ get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`), post: (u: string, b: object = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).send(b) });
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const IT = '/v1/admin/it';
const U: Record<string, { id: string; tok: string }> = {};
const ticket = async (o: object = {}) => (await as(U.staff.tok).post(`${IT}/tickets`, { kind: 'incident', title: 'POS printer offline', description: 'The cash desk printer shows offline again.', category: 'hardware', ...o })).body.id as string;

beforeAll(async () => {
  t = await setup();
  const mk = async (n: string, roles: string[]) => { const id = await seedUser(t.db, t.boot, `${n}@test.dz`); for (const r of roles) await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, t.boot.roleIds[r], 'company']); U[n] = { id, tok: await login(`${n}@test.dz`) }; };
  await mk('agent', ['it_agent']); await mk('agent2', ['it_agent']); await mk('staff', []);
});
afterAll(async () => { await t.app.close(); });

describe('IT problems', () => {
  let p: string, i1: string, i2: string, i3: string;
  it('only agents record a problem; incidents are linked once; requests cannot be', async () => {
    i1 = await ticket(); i2 = await ticket(); i3 = await ticket(); const req = await ticket({ kind: 'request', title: 'New mouse please' });
    expect((await as(U.staff.tok).post(`${IT}/problems`, { title: 'Printers drop', description: 'Printers lose the network every day.', priority: 'high' })).status).toBe(403);
    const c = await as(U.agent.tok).post(`${IT}/problems`, { title: 'Printers drop', description: 'Printers lose the network every day.', priority: 'high', ticketIds: [i1, i2] });
    expect(c.status).toBe(201); expect(c.body.problemNo).toMatch(/^PRB-\d{5}$/); p = c.body.id;
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/link`, { ticketId: req })).body.code).toBe('problem_needs_incident');
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/link`, { ticketId: i1 })).body.code).toBe('already_linked');
    const other = (await as(U.agent.tok).post(`${IT}/problems`, { title: 'Other', description: 'Something else entirely.', priority: 'low' })).body.id;
    expect((await as(U.agent.tok).post(`${IT}/problems/${other}/link`, { ticketId: i2 })).body.code).toBe('incident_has_problem');
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/link`, { ticketId: i3 })).status).toBe(200);
    const ev = (await t.db.query(`select kind, to_value from it_ticket_events where ticket_id=$1 and kind='linked'`, [i3])).rows; expect(ev).toEqual([{ kind: 'linked', to_value: c.body.problemNo }]);
  });
  it('a known error needs a workaround, which the incident screen can show', async () => {
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/known-error`, { workaround: 'short' })).status).toBe(400);
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/known-error`, { workaround: 'Restart the printer switch, then reprint.' })).body.status).toBe('known_error');
    expect((await as(U.agent2.tok).get(`${IT}/tickets/${i1}/problem`)).body).toMatchObject({ status: 'known_error', workaround: 'Restart the printer switch, then reprint.' });
    await expect(t.db.query(`update it_problems set workaround=null where id=$1`, [p])).rejects.toThrow();   // a known error never loses its workaround
  });
  it('resolving needs the root cause; open linked incidents get a note and their assignee is told; closed ones are left alone', async () => {
    await as(U.agent.tok).post(`${IT}/tickets/${i1}/assign`, { assigneeId: U.agent2.id });
    await as(U.agent.tok).post(`${IT}/tickets/${i3}/assign`, { assigneeId: U.agent.id }); await as(U.agent.tok).post(`${IT}/tickets/${i3}/start`);
    await as(U.agent.tok).post(`${IT}/tickets/${i3}/resolve`, { resolution: 'Printer replaced by a new one today.' });
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/close`)).body.code).toBe('problem_status');                 // resolve first
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/resolve`, { rootCause: 'too short' })).status).toBe(400);
    const r = await as(U.agent.tok).post(`${IT}/problems/${p}/resolve`, { rootCause: 'The switch firmware resets every night at 03:00.' });
    expect(r.body).toMatchObject({ status: 'resolved', openIncidents: 2 });                                              // i1 and i2; i3 was resolved
    const notes = (await t.db.query(`select ticket_id from it_ticket_events where kind='internal_note' and body like 'Problem PRB-%resolved%'`)).rows.map((x: any) => x.ticket_id).sort();
    expect(notes).toEqual([i1, i2].sort());
    const told = (await t.db.query(`select user_id, params from notifications where kind='it_problem_resolved'`)).rows;
    expect(told).toEqual([expect.objectContaining({ user_id: U.agent2.id })]);                                           // i2 has no assignee
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/known-error`, { workaround: 'Too late for a workaround.' })).body.code).toBe('problem_status');
  });
  it('closing, the list order and the history', async () => {
    expect((await as(U.staff.tok).post(`${IT}/problems/${p}/close`)).status).toBe(403);   // every step needs the agent permission
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/close`)).body.status).toBe('closed');
    expect((await as(U.agent.tok).post(`${IT}/problems/${p}/link`, { ticketId: await ticket() })).body.code).toBe('problem_closed');
    const list = (await as(U.agent.tok).get(`${IT}/problems`)).body;
    expect(list.map((x: any) => x.status)).toEqual(['open', 'closed']); expect(list[1]).toMatchObject({ incidents: 3, open_incidents: 2 });
    const g = (await as(U.agent.tok).get(`${IT}/problems/${p}`)).body;
    expect(g.events.map((e: any) => e.kind)).toEqual(['created', 'linked', 'linked', 'linked', 'workaround', 'root_cause', 'status']);
    await expect(t.db.query('delete from it_problem_events where problem_id=$1', [p])).rejects.toThrow();
    expect((await as(U.staff.tok).get(`${IT}/problems`)).status).toBe(403);
  });
});
