import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * IT problems: the cause behind repeated incidents. Agents (it.agent) record and work them; anyone with it.read can read them.
 * open -> known_error (a workaround is written) -> resolved (the root cause is written, optionally with the change that fixed it) -> closed.
 * When a problem is resolved, every still-open incident linked to it gets a note and its assignee is told, so nobody keeps working blind.
 */
@Injectable()
export class ItProblemsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  private async agent(u: AuthUser, q: Queryable) { await this.authz.assert(u.id, 'it.agent', {}, q); }
  private async event(q: Queryable, id: string, actor: string, kind: string, body?: string) { await q.query('insert into it_problem_events(problem_id,actor_id,kind,body) values ($1,$2,$3,$4)', [id, actor, kind, body ?? null]); }
  private async load(q: Queryable, u: AuthUser, id: string) {
    const p = (await q.query('select * from it_problems where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!p) throw new NotFoundException({ code: 'problem_not_found' });
    return p;
  }

  async create(u: AuthUser, d: { title: string; description: string; priority: string; ownerId?: string; ticketIds?: string[] }) {
    return this.db.tx(async q => {
      await this.agent(u, q);
      if (d.ownerId && !(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active' and user_type='staff'`, [d.ownerId, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const no = `PRB-${String((await q.query(`select nextval('it_problem_no_seq') as n`)).rows[0].n).padStart(5, '0')}`;
      const p = (await q.query('insert into it_problems(company_id,problem_no,title,description,priority,owner_id,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [u.companyId, no, d.title, d.description, d.priority, d.ownerId ?? u.id, u.id])).rows[0];
      await this.event(q, p.id, u.id, 'created', d.description);
      for (const tid of d.ticketIds ?? []) await this.linkIn(q, u, p.id, no, tid);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.problem_created', entityType: 'it_problem', entityId: p.id, after: { problemNo: no, priority: d.priority } });
      return { id: p.id, problemNo: no, status: 'open' };
    });
  }

  private async linkIn(q: Queryable, u: AuthUser, problemId: string, problemNo: string, ticketId: string) {
    const t = (await q.query('select id, kind, ticket_no from it_tickets where id=$1 and company_id=$2', [ticketId, u.companyId])).rows[0];
    if (!t) throw new NotFoundException({ code: 'ticket_not_found' });
    if (t.kind !== 'incident') throw new BadRequestException({ code: 'problem_needs_incident' });
    const other = (await q.query('select p.problem_no from it_problem_incidents i join it_problems p on p.id=i.problem_id where i.ticket_id=$1', [ticketId])).rows[0];
    if (other) throw new ConflictException({ code: other.problem_no === problemNo ? 'already_linked' : 'incident_has_problem' });
    await q.query('insert into it_problem_incidents(problem_id,ticket_id,linked_by) values ($1,$2,$3)', [problemId, ticketId, u.id]);
    await this.event(q, problemId, u.id, 'linked', t.ticket_no);
    await q.query(`insert into it_ticket_events(ticket_id,actor_id,kind,body,to_value) values ($1,$2,'linked',$3,$4)`, [ticketId, u.id, `Problem ${problemNo}`, problemNo]);
  }

  async link(u: AuthUser, id: string, ticketId: string) {
    return this.db.tx(async q => {
      await this.agent(u, q);
      const p = await this.load(q, u, id);
      if (p.status === 'closed') throw new ConflictException({ code: 'problem_closed' });
      await this.linkIn(q, u, id, p.problem_no, ticketId);
      return { id, ticketId };
    });
  }

  async knownError(u: AuthUser, id: string, workaround: string) {
    return this.db.tx(async q => {
      await this.agent(u, q);
      const p = await this.load(q, u, id);
      if (!['open', 'known_error'].includes(p.status)) throw new ConflictException({ code: 'problem_status', status: p.status });
      await q.query(`update it_problems set status='known_error', workaround=$2 where id=$1`, [id, workaround]);
      await this.event(q, id, u.id, 'workaround', workaround);
      return { id, status: 'known_error' };
    });
  }

  async resolve(u: AuthUser, id: string, d: { rootCause: string; changeId?: string }) {
    return this.db.tx(async q => {
      await this.agent(u, q);
      const p = await this.load(q, u, id);
      if (!['open', 'known_error'].includes(p.status)) throw new ConflictException({ code: 'problem_status', status: p.status });
      if (d.changeId && !(await q.query('select 1 from it_changes where id=$1 and company_id=$2', [d.changeId, u.companyId])).rowCount) throw new NotFoundException({ code: 'change_not_found' });
      await q.query(`update it_problems set status='resolved', root_cause=$2, change_id=coalesce($3, change_id), resolved_at=now() where id=$1`, [id, d.rootCause, d.changeId ?? null]);
      await this.event(q, id, u.id, 'root_cause', d.rootCause);
      const open = (await q.query(`select t.id, t.assignee_id, t.ticket_no from it_problem_incidents i join it_tickets t on t.id=i.ticket_id where i.problem_id=$1 and t.status not in ('resolved','closed','cancelled')`, [id])).rows;
      for (const t of open) {
        await q.query(`insert into it_ticket_events(ticket_id,actor_id,kind,body) values ($1,$2,'internal_note',$3)`, [t.id, u.id, `Problem ${p.problem_no} resolved. Root cause: ${d.rootCause}`.slice(0, 4000)]);
        if (t.assignee_id && t.assignee_id !== u.id) await this.notifications.notify(q, t.assignee_id, 'it_problem_resolved', { ref: t.ticket_no, problem: p.problem_no });
      }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.problem_resolved', entityType: 'it_problem', entityId: id, after: { rootCause: d.rootCause, changeId: d.changeId ?? null, openIncidentsTold: open.length } });
      return { id, status: 'resolved', openIncidents: open.length };
    });
  }

  async close(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      await this.agent(u, q);
      const p = await this.load(q, u, id);
      if (p.status !== 'resolved') throw new ConflictException({ code: 'problem_status', status: p.status });
      await q.query(`update it_problems set status='closed', closed_at=now() where id=$1`, [id]);
      await this.event(q, id, u.id, 'status', 'closed');
      return { id, status: 'closed' };
    });
  }

  async list(u: AuthUser, status?: string) {
    await this.authz.assertAny(u.id, 'it.read');
    return (await this.db.query(`select p.id, p.problem_no, p.title, p.priority, p.status, p.owner_id, p.created_at, p.resolved_at,
        (select count(*)::int from it_problem_incidents i where i.problem_id=p.id) as incidents,
        (select count(*)::int from it_problem_incidents i join it_tickets t on t.id=i.ticket_id where i.problem_id=p.id and t.status not in ('resolved','closed','cancelled')) as open_incidents
      from it_problems p where p.company_id=$1 and ($2::text is null or p.status=$2) order by case p.status when 'open' then 0 when 'known_error' then 1 when 'resolved' then 2 else 3 end, p.created_at desc limit 200`, [u.companyId, status ?? null])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'it.read');
    const p = (await this.db.query('select * from it_problems where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!p) throw new NotFoundException({ code: 'problem_not_found' });
    p.incidents = (await this.db.query('select t.id, t.ticket_no, t.title, t.status, t.priority from it_problem_incidents i join it_tickets t on t.id=i.ticket_id where i.problem_id=$1 order by t.created_at', [id])).rows;
    p.events = (await this.db.query('select kind, body, actor_id, created_at from it_problem_events where problem_id=$1 order by id', [id])).rows;
    return p;
  }

  /** For the ticket screen: the problem an incident belongs to, with its workaround, so the agent can apply it at once. */
  async forTicket(u: AuthUser, ticketId: string) {
    await this.authz.assertAny(u.id, 'it.read');
    return (await this.db.query(`select p.id, p.problem_no, p.title, p.status, p.workaround from it_problem_incidents i join it_problems p on p.id=i.problem_id where i.ticket_id=$1 and p.company_id=$2`, [ticketId, u.companyId])).rows[0] ?? null;
  }
}
