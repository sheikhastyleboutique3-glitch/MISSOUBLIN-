import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';

const PRIORITIES = ['critical', 'high', 'medium', 'low'];
const minutes = (d: Date, m: number) => new Date(d.getTime() + m * 60000);

/**
 * IT tickets. Deadlines come from service targets that management enters; with no target for a priority there is no deadline and the ticket says so.
 * Time spent waiting for the requester does not count against the resolve deadline. Clock time is continuous (no business-hours calendar yet).
 * Everyone who works on a ticket leaves a permanent timeline entry. Internal notes are invisible to the requester.
 */
@Injectable()
export class ItTicketsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  // ---- service targets ----
  async setTarget(u: AuthUser, d: { priority: string; responseMinutes: number; resolveMinutes: number }) {
    await this.authz.assert(u.id, 'it.sla.manage');
    if (d.resolveMinutes < d.responseMinutes) throw new BadRequestException({ code: 'sla_invalid' });
    return this.db.tx(async q => {
      const before = (await q.query('select response_minutes, resolve_minutes from it_sla_policies where company_id=$1 and priority=$2', [u.companyId, d.priority])).rows[0] ?? null;
      await q.query(`insert into it_sla_policies(company_id,priority,response_minutes,resolve_minutes,updated_by) values ($1,$2,$3,$4,$5)
        on conflict (company_id, priority) do update set response_minutes=excluded.response_minutes, resolve_minutes=excluded.resolve_minutes, updated_by=excluded.updated_by, updated_at=now()`, [u.companyId, d.priority, d.responseMinutes, d.resolveMinutes, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.sla_set', entityType: 'it_sla', entityId: u.companyId, before, after: d });
      return { priority: d.priority, responseMinutes: d.responseMinutes, resolveMinutes: d.resolveMinutes, appliesTo: 'tickets created or re-prioritised from now on' };
    });
  }
  async targets(u: AuthUser) {
    await this.authz.assertAny(u.id, 'it.read');
    const rows = (await this.db.query('select priority, response_minutes, resolve_minutes from it_sla_policies where company_id=$1', [u.companyId])).rows;
    return PRIORITIES.map(p => rows.find((r: any) => r.priority === p) ?? { priority: p, response_minutes: null, resolve_minutes: null });
  }
  private async due(q: Queryable, companyId: string, priority: string, from: Date, paused: number) {
    const t = (await q.query('select response_minutes, resolve_minutes from it_sla_policies where company_id=$1 and priority=$2', [companyId, priority])).rows[0];
    return t ? { response: minutes(from, t.response_minutes), resolve: minutes(from, t.resolve_minutes + paused) } : { response: null, resolve: null };
  }
  private async event(q: Queryable, ticketId: string, actor: string, kind: string, body?: string, from?: string, to?: string) {
    await q.query('insert into it_ticket_events(ticket_id,actor_id,kind,body,from_value,to_value) values ($1,$2,$3,$4,$5,$6)', [ticketId, actor, kind, body ?? null, from ?? null, to ?? null]);
  }

  // ---- tickets ----
  /** Any staff member can ask for IT help. The requester proposes a priority; an agent can change it. */
  async create(u: AuthUser, d: { kind: string; title: string; description: string; category: string; priority?: string; assetId?: string }) {
    return this.db.tx(async q => {
      if (d.assetId && !(await q.query('select 1 from fixed_assets where id=$1 and company_id=$2', [d.assetId, u.companyId])).rowCount) throw new NotFoundException({ code: 'asset_not_found' });
      const now = new Date(), priority = d.priority ?? 'medium', due = await this.due(q, u.companyId, priority, now, 0);
      const no = `IT-${String((await q.query(`select nextval('it_ticket_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
      const t = (await q.query(`insert into it_tickets(company_id,ticket_no,kind,title,description,category,priority,requester_id,asset_id,response_due,resolve_due,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [u.companyId, no, d.kind, d.title, d.description, d.category, priority, u.id, d.assetId ?? null, due.response, due.resolve, now])).rows[0];
      await this.event(q, t.id, u.id, 'created', d.description);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.ticket_created', entityType: 'it_ticket', entityId: t.id, after: { ticketNo: no, kind: d.kind, category: d.category, priority } });
      return { id: t.id, ticketNo: no, priority, responseDue: due.response, resolveDue: due.resolve, hasTarget: !!due.resolve };
    });
  }

  private async load(q: Queryable, u: AuthUser, id: string, lock = true) {
    const t = (await q.query(`select * from it_tickets where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!t) throw new NotFoundException({ code: 'ticket_not_found' });
    return t;
  }
  private async isAgent(u: AuthUser, q: Queryable = this.db) { return this.authz.has(await this.authz.scopeFor(u.id, 'it.agent', q)); }
  private async needAgent(u: AuthUser, q: Queryable) { if (!(await this.isAgent(u, q))) await this.authz.assert(u.id, 'it.agent', {}, q); }
  private async markResponse(q: Queryable, t: any, now: Date) { if (!t.first_response_at) await q.query('update it_tickets set first_response_at=$2 where id=$1', [t.id, now]); }

  async assign(u: AuthUser, id: string, assigneeId: string) {
    return this.db.tx(async q => {
      await this.needAgent(u, q);
      const t = await this.load(q, u, id);
      if (['resolved', 'closed', 'cancelled'].includes(t.status)) throw new ConflictException({ code: 'ticket_final', status: t.status });
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [assigneeId, u.companyId])).rowCount || !(await this.isAgent({ ...u, id: assigneeId } as AuthUser, q))) throw new BadRequestException({ code: 'it_assignee_not_agent' });
      await q.query(`update it_tickets set assignee_id=$2, status=case when status='new' then 'assigned' else status end where id=$1`, [id, assigneeId]);
      await this.event(q, id, u.id, 'assigned', undefined, t.assignee_id ?? undefined, assigneeId);
      if (assigneeId !== u.id) await this.notifications.notify(q, assigneeId, 'it_ticket_assigned', { ref: t.ticket_no, title: t.title });
      return { id, assigneeId };
    });
  }

  async start(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      await this.needAgent(u, q);
      const t = await this.load(q, u, id);
      if (!['new', 'assigned'].includes(t.status)) throw new ConflictException({ code: 'ticket_cannot_start', status: t.status });
      const now = new Date(); await this.markResponse(q, t, now);
      await q.query(`update it_tickets set status='in_progress', assignee_id=coalesce(assignee_id,$2) where id=$1`, [id, u.id]);
      await this.event(q, id, u.id, 'status', undefined, t.status, 'in_progress');
      return { id, status: 'in_progress' };
    });
  }

  /** Agents may write public replies or internal notes. The requester may reply publicly, which also resumes a ticket waiting for them. */
  async comment(u: AuthUser, id: string, d: { body: string; internal?: boolean }) {
    return this.db.tx(async q => {
      const t = await this.load(q, u, id);
      const agent = await this.isAgent(u, q);
      if (!agent && t.requester_id !== u.id) throw new NotFoundException({ code: 'ticket_not_found' });
      if (d.internal && !agent) throw new ForbiddenException({ code: 'internal_note_agents_only' });
      if (['closed', 'cancelled'].includes(t.status)) throw new ConflictException({ code: 'ticket_final', status: t.status });
      const now = new Date();
      await this.event(q, id, u.id, d.internal ? 'internal_note' : 'comment', d.body);
      if (agent && !d.internal) {
        await this.markResponse(q, t, now);
        if (t.requester_id !== u.id) await this.notifications.notify(q, t.requester_id, 'it_ticket_reply', { ref: t.ticket_no });
      }
      let status = t.status;
      if (!agent && t.status === 'pending_requester') status = await this.resume(q, t, now);
      return { id, status };
    });
  }
  private async resume(q: Queryable, t: any, now: Date) {
    const lost = Math.max(0, Math.ceil((now.getTime() - new Date(t.pending_since).getTime()) / 60000));
    await q.query(`update it_tickets set status='in_progress', pending_since=null, paused_minutes=paused_minutes+$2, resolve_due=case when resolve_due is null then null else resolve_due + ($2 * interval '1 minute') end where id=$1`, [t.id, lost]);
    await this.event(q, t.id, t.requester_id, 'status', undefined, 'pending_requester', 'in_progress');
    return 'in_progress';
  }

  /** The agent needs information: the resolve clock stops until the requester answers. */
  async askRequester(u: AuthUser, id: string, question: string) {
    return this.db.tx(async q => {
      await this.needAgent(u, q);
      const t = await this.load(q, u, id);
      if (!['new', 'assigned', 'in_progress'].includes(t.status)) throw new ConflictException({ code: 'ticket_cannot_wait', status: t.status });
      const now = new Date(); await this.markResponse(q, t, now);
      await q.query(`update it_tickets set status='pending_requester', pending_since=$2, assignee_id=coalesce(assignee_id,$3) where id=$1`, [id, now, u.id]);
      await this.event(q, id, u.id, 'comment', question); await this.event(q, id, u.id, 'status', undefined, t.status, 'pending_requester');
      if (t.requester_id !== u.id) await this.notifications.notify(q, t.requester_id, 'it_ticket_question', { ref: t.ticket_no });
      return { id, status: 'pending_requester' };
    });
  }

  async setPriority(u: AuthUser, id: string, priority: string, reason: string) {
    return this.db.tx(async q => {
      await this.needAgent(u, q);
      const t = await this.load(q, u, id);
      if (['resolved', 'closed', 'cancelled'].includes(t.status)) throw new ConflictException({ code: 'ticket_final', status: t.status });
      const due = await this.due(q, u.companyId, priority, new Date(t.created_at), t.paused_minutes);
      await q.query('update it_tickets set priority=$2, response_due=$3, resolve_due=$4 where id=$1', [id, priority, t.first_response_at ? t.response_due : due.response, due.resolve]);
      await this.event(q, id, u.id, 'priority', reason, t.priority, priority);
      return { id, priority, responseDue: t.first_response_at ? t.response_due : due.response, resolveDue: due.resolve };
    });
  }

  async resolve(u: AuthUser, id: string, resolution: string) {
    return this.db.tx(async q => {
      await this.needAgent(u, q);
      const t = await this.load(q, u, id);
      if (!['assigned', 'in_progress', 'new'].includes(t.status)) throw new ConflictException({ code: 'ticket_cannot_resolve', status: t.status });
      const now = new Date(); await this.markResponse(q, t, now);
      await q.query(`update it_tickets set status='resolved', resolved_at=$2, resolution=$3, assignee_id=coalesce(assignee_id,$4) where id=$1`, [id, now, resolution, u.id]);
      await this.event(q, id, u.id, 'status', resolution, t.status, 'resolved');
      if (t.requester_id !== u.id) await this.notifications.notify(q, t.requester_id, 'it_ticket_resolved', { ref: t.ticket_no });
      return { id, status: 'resolved' };
    });
  }

  /** The requester confirms the fix (or the agent closes it). Closed tickets are final. */
  async close(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const t = await this.load(q, u, id);
      if (t.requester_id !== u.id) await this.needAgent(u, q);
      if (t.status !== 'resolved') throw new ConflictException({ code: 'it_ticket_not_resolved', status: t.status });
      await q.query(`update it_tickets set status='closed', closed_at=$2 where id=$1`, [id, new Date()]);
      await this.event(q, id, u.id, 'status', undefined, 'resolved', 'closed');
      return { id, status: 'closed' };
    });
  }

  /** The requester says the problem is not fixed. Only possible while the ticket is resolved, not once closed. */
  async reopen(u: AuthUser, id: string, reason: string) {
    return this.db.tx(async q => {
      const t = await this.load(q, u, id);
      if (t.requester_id !== u.id) throw new ForbiddenException({ code: 'not_your_ticket' });
      if (t.status !== 'resolved') throw new ConflictException({ code: 'it_ticket_not_resolved', status: t.status });
      await q.query(`update it_tickets set status='in_progress', resolved_at=null where id=$1`, [id]);
      await this.event(q, id, u.id, 'status', reason, 'resolved', 'in_progress');
      if (t.assignee_id) await this.notifications.notify(q, t.assignee_id, 'it_ticket_reopened', { ref: t.ticket_no });
      return { id, status: 'in_progress' };
    });
  }

  async cancel(u: AuthUser, id: string, reason: string) {
    return this.db.tx(async q => {
      const t = await this.load(q, u, id);
      if (t.requester_id !== u.id) await this.needAgent(u, q);
      if (['resolved', 'closed', 'cancelled'].includes(t.status)) throw new ConflictException({ code: 'ticket_final', status: t.status });
      await q.query(`update it_tickets set status='cancelled', closed_at=$2 where id=$1`, [id, new Date()]);
      await this.event(q, id, u.id, 'status', reason, t.status, 'cancelled');
      return { id, status: 'cancelled' };
    });
  }

  private readonly cols = `t.id, t.ticket_no, t.kind, t.title, t.category, t.priority, t.status, t.requester_id, t.assignee_id, t.asset_id, t.response_due, t.resolve_due, t.first_response_at, t.resolved_at, t.created_at,
    (t.response_due is not null and coalesce(t.first_response_at, $3::timestamptz) > t.response_due) as response_breached,
    (t.resolve_due is not null and t.status <> 'cancelled' and coalesce(t.resolved_at, case when t.status='pending_requester' then t.pending_since else $3::timestamptz end) > t.resolve_due) as resolve_breached`;

  /** Requesters see their own tickets; agents see all. */
  async list(u: AuthUser, f: { status?: string; mine?: boolean; breached?: boolean } = {}) {
    const agent = await this.isAgent(u);
    const rows = (await this.db.query(
      `select ${this.cols} from it_tickets t where t.company_id=$1 and ($2::boolean or t.requester_id=$4) and ($5::text is null or t.status=$5) and ($6::boolean = false or t.assignee_id=$4)
        order by t.created_at desc ${pageSql(300)}`, [u.companyId, agent, new Date(), u.id, f.status ?? null, !!f.mine && agent])).rows;
    return f.breached ? rows.filter((r: any) => r.response_breached || r.resolve_breached) : rows;
  }

  async get(u: AuthUser, id: string) {
    const agent = await this.isAgent(u);
    const t = (await this.db.query(`select ${this.cols}, t.description, t.resolution, t.paused_minutes, t.change_id from it_tickets t where t.id=$1 and t.company_id=$2`, [id, u.companyId, new Date()])).rows[0];
    if (!t || (!agent && t.requester_id !== u.id)) throw new NotFoundException({ code: 'ticket_not_found' });
    t.hasTarget = t.resolve_due !== null;
    t.timeline = (await this.db.query(`select actor_id, kind, body, from_value, to_value, created_at from it_ticket_events where ticket_id=$1 and ($2::boolean or kind <> 'internal_note') order by id`, [id, agent])).rows;
    return t;
  }

  async linkChange(u: AuthUser, id: string, changeId: string) {
    return this.db.tx(async q => {
      await this.needAgent(u, q);
      const t = await this.load(q, u, id);
      if (!(await q.query('select 1 from it_changes where id=$1 and company_id=$2', [changeId, u.companyId])).rowCount) throw new NotFoundException({ code: 'change_not_found' });
      await q.query('update it_tickets set change_id=$2 where id=$1', [id, changeId]);
      await this.event(q, id, u.id, 'linked', undefined, t.change_id ?? undefined, changeId);
      return { id, changeId };
    });
  }

  /** Counts and times for the IT manager. Averages are over resolved tickets only, and tickets without a target are counted separately. */
  async summary(u: AuthUser) {
    await this.authz.assertAny(u.id, 'it.read');
    const now = new Date();
    return (await this.db.query(
      `select count(*) filter (where status not in ('closed','cancelled','resolved'))::int as open,
              count(*) filter (where status='new')::int as unassigned_new,
              count(*) filter (where status not in ('closed','cancelled','resolved') and resolve_due is not null and resolve_due < $2)::int as open_past_resolve_due,
              count(*) filter (where status not in ('closed','cancelled','resolved') and first_response_at is null and response_due is not null and response_due < $2)::int as open_without_response_past_due,
              count(*) filter (where resolve_due is null and status not in ('closed','cancelled'))::int as without_target,
              round(avg(extract(epoch from (resolved_at - created_at))/60) filter (where resolved_at is not null))::int as avg_resolve_minutes_elapsed
         from it_tickets where company_id=$1`, [u.companyId, now])).rows[0];
  }
}
