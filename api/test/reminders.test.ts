import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { RemindersService } from '../src/modules/workflow/reminders.service';

let t: Awaited<ReturnType<typeof setup>>; let rem: RemindersService;
const U: Record<string, string> = {};
const cid = () => t.boot.companyId;
const notes = async (uid: string, kind: string) => (await t.db.query('select params from notifications where user_id=$1 and kind=$2 order by created_at', [uid, kind])).rows.map((r: any) => r.params);

beforeAll(async () => {
  t = await setup(); rem = t.get(RemindersService);
  for (const [n, role] of [['fleet', 'fleet_manager'], ['agent1', 'it_agent'], ['agent2', 'it_agent'], ['staff', 'hr'], ['plain', undefined]] as const) U[n] = await seedUser(t.db, t.boot, `${n}@rem.dz`, role);
  U.ceo = (await t.db.query(`select id from users where email='ceo@test.dz'`)).rows[0].id;
});
afterAll(async () => { await t.app.close(); });

describe('vehicle paper reminders', () => {
  it('tells fleet managers once when a paper is about to expire, once more when it has expired; older papers and retired vehicles are ignored', async () => {
    const v = (await t.db.query(`insert into vehicles(company_id,type,plate) values ($1,'car','16-111-01') returning id`, [cid()])).rows[0].id;
    const r = (await t.db.query(`insert into vehicles(company_id,type,plate,status) values ($1,'van','16-222-01','retired') returning id`, [cid()])).rows[0].id;
    await t.db.query(`insert into vehicle_documents(vehicle_id,kind,expires_on) values ($1,'insurance',current_date + 10), ($1,'registration',current_date - 400), ($1,'registration',current_date + 300), ($2,'insurance',current_date + 1)`, [v, r]);
    expect((await rem.vehicleDocumentsFor(cid())).notified).toBe(1);
    expect((await notes(U.fleet, 'vehicle_document_expiring')).map((p: any) => [p.plate, p.kind])).toEqual([['16-111-01', 'insurance']]);
    expect((await notes(U.plain, 'vehicle_document_expiring'))).toEqual([]);         // only people who manage the fleet
    expect((await notes(U.staff, 'vehicle_document_expiring'))).toEqual([]); expect((await notes(U.agent1, 'vehicle_document_expiring'))).toEqual([]);   // other roles: no
    expect((await rem.vehicleDocumentsFor(cid())).notified).toBe(0);                  // not every day
    await t.db.query(`update vehicle_documents set expires_on=current_date - 1 where vehicle_id=$1 and kind='insurance'`, [v]);
    expect((await rem.vehicleDocumentsFor(cid())).notified).toBe(1);
    expect((await notes(U.fleet, 'vehicle_document_expired'))).toHaveLength(1);
    expect((await rem.vehicleDocumentsFor(cid())).notified).toBe(0);
    const text = (await request(t.app.getHttpServer()).get('/v1/notifications').set('Authorization', `Bearer ${(await request(t.app.getHttpServer()).post('/v1/auth/login').send({ identifier: 'fleet@rem.dz', password: PW })).body.accessToken}`)).body;
    expect(text.some((n: any) => /16-111-01/.test(n.text))).toBe(true);              // rendered in the person's language
  });
});

describe('policy acknowledgment reminders', () => {
  it('reminds every active staff member who has not acknowledged the version in force, at most once per period; a new version asks again', async () => {
    const p = (await t.db.query(`insert into policies(company_id,policy_no,title,category,owner_id,mandatory,current_version,created_by) values ($1,'POL-1','Conduct','conduct',$2,true,1,$2) returning id`, [cid(), U.ceo])).rows[0].id;
    await t.db.query(`insert into policies(company_id,policy_no,title,category,owner_id,mandatory,current_version,created_by) values ($1,'POL-2','Optional','conduct',$2,false,1,$2)`, [cid(), U.ceo]);
    await t.db.query(`insert into policy_acknowledgments(policy_id,version_no,user_id) values ($1,1,$2)`, [p, U.staff]);
    const first = await rem.policyAcknowledgmentsFor(cid());
    const staffCount = (await t.db.query(`select count(*)::int n from users where company_id=$1 and status='active' and user_type='staff'`, [cid()])).rows[0].n;
    expect(first.reminded).toBe(staffCount - 1);                                       // everyone except the one who acknowledged; optional policy never
    expect(await notes(U.staff, 'policy_ack_reminder')).toEqual([]);
    expect((await notes(U.plain, 'policy_ack_reminder')).map((x: any) => x.policyNo)).toEqual(['POL-1']);
    expect((await rem.policyAcknowledgmentsFor(cid())).reminded).toBe(0);              // not again within the period
    await t.db.query(`update policies set current_version=2 where id=$1`, [p]);
    expect((await rem.policyAcknowledgmentsFor(cid())).reminded).toBe(staffCount);    // a new version asks everyone again
  });
});

describe('IT ticket deadline reminders', () => {
  it('tells the assignee when the deadline is near and again when it has passed; unassigned tickets go to every IT agent; paused or resolved tickets are skipped', async () => {
    const mk = async (no: string, status: string, dueInMin: number, assignee: string | null) => (await t.db.query(
      `insert into it_tickets(company_id,ticket_no,kind,title,description,category,priority,status,requester_id,assignee_id,resolve_due) values ($1,$2,'incident','T '||$2,'d','hardware','high',$3,$4,$5, now() + ($6 * interval '1 minute')) returning id`,
      [cid(), no, status, U.plain, assignee, dueInMin])).rows[0].id;
    const a = await mk('IT-1', 'in_progress', 60, U.agent1); await mk('IT-2', 'new', 30, null); await mk('IT-3', 'pending_requester', 10, U.agent1);
    await mk('IT-4', 'resolved', -10, U.agent1); await mk('IT-5', 'assigned', 60 * 24, U.agent1);
    expect((await rem.itTicketDeadlinesFor(cid())).notified).toBe(2);
    expect((await notes(U.agent1, 'it_ticket_due_soon')).map((x: any) => x.ticketNo).sort()).toEqual(['IT-1', 'IT-2']);
    expect((await notes(U.agent2, 'it_ticket_due_soon')).map((x: any) => x.ticketNo)).toEqual(['IT-2']);   // not assigned: every agent
    expect((await rem.itTicketDeadlinesFor(cid())).notified).toBe(0);
    await t.db.query(`update it_tickets set resolve_due = now() - interval '1 minute' where id=$1`, [a]);
    expect((await rem.itTicketDeadlinesFor(cid())).notified).toBe(1);
    expect((await notes(U.agent1, 'it_ticket_overdue')).map((x: any) => x.ticketNo)).toEqual(['IT-1']);
    expect(await notes(U.agent2, 'it_ticket_overdue')).toEqual([]);
  });
});
