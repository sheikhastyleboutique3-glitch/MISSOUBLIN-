import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { toCents, fromCents } from '../../common/money';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

export const CATEGORIES = ['order_problem', 'delivery_delay', 'missing_parcel', 'damaged_goods', 'payment', 'refund', 'merchant_complaint', 'driver_complaint', 'account_problem', 'technical_issue', 'other'] as const;
const ALLOWED: Record<string, string[]> = {
  new: ['assigned', 'in_progress', 'escalated', 'resolved'],
  assigned: ['in_progress', 'new', 'escalated', 'resolved'],
  in_progress: ['waiting_customer', 'escalated', 'resolved'],
  waiting_customer: ['in_progress', 'resolved', 'escalated'],
  escalated: ['assigned', 'in_progress', 'resolved'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};
const MAX_OPEN_PER_REQUESTER = 20;
const REFUND = 'refund';

type T = any;

@Injectable()
export class TicketsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly notifications: NotificationsService, private readonly approvals: ApprovalsService, private readonly settings: SettingsService) {}

  onModuleInit() {
    this.approvals.register(REFUND,
      async (q, req) => {
        const r = (await q.query(`update refund_requests set status='approved', decided_at=now() where id=$1 and status='pending' returning *`, [(req.payload as any).refundId])).rows[0];
        if (!r) throw new Error('refund request is no longer pending');
        await this.event(q, r.ticket_id, 'refund_approved', null, null, null, `amount ${r.amount}`);
        const tk = (await q.query('select requester_id, ticket_no from tickets where id=$1', [r.ticket_id])).rows[0];
        await this.notifications.notify(q, tk.requester_id, 'refund_approved', { ticket: tk.ticket_no, amount: r.amount });
      },
      async (q, req) => {
        const r = (await q.query(`update refund_requests set status='rejected', decided_at=now() where id=$1 and status='pending' returning *`, [(req.payload as any).refundId])).rows[0];
        if (!r) return;
        await this.event(q, r.ticket_id, 'refund_rejected', null, null, null, `amount ${r.amount}`);
        const tk = (await q.query('select requester_id, ticket_no from tickets where id=$1', [r.ticket_id])).rows[0];
        await this.notifications.notify(q, tk.requester_id, 'refund_rejected', { ticket: tk.ticket_no });
      });
  }

  // ---------- helpers ----------
  private async event(q: Queryable, ticketId: string, kind: string, from: string | null, to: string | null, actorId: string | null, note?: string | null) {
    await q.query('insert into ticket_events(ticket_id,kind,from_status,to_status,actor_id,note) values ($1,$2,$3,$4,$5,$6)', [ticketId, kind, from, to, actorId, note ?? null]);
  }

  private async move(q: Queryable, tk: T, to: string, actorId: string, note?: string, extra: Record<string, unknown> = {}) {
    if (!ALLOWED[tk.status].includes(to)) throw new ConflictException({ code: 'invalid_ticket_transition', from: tk.status, to });
    const sets = ['status=$2', 'updated_at=now()']; const vals: unknown[] = [tk.id, to];
    for (const [k, v] of Object.entries(extra)) { vals.push(v); sets.push(`${k}=$${vals.length}`); }
    if (to === 'resolved') sets.push('resolved_at=now()'); if (to === 'closed') sets.push('closed_at=now()');
    const r = (await q.query(`update tickets set ${sets.join(',')} where id=$1 returning *`, vals)).rows[0];
    await this.event(q, tk.id, 'status', tk.status, to, actorId, note);
    return r as T;
  }

  private async lock(q: Queryable, companyId: string, id: string) {
    const tk = (await q.query('select * from tickets where id=$1 and company_id=$2 for update', [id, companyId])).rows[0];
    if (!tk) throw new NotFoundException({ code: 'ticket_not_found' });
    return tk as T;
  }

  /** Working a ticket needs the permission AND the ticket being yours (or supervisor rights). */
  private async mayWork(q: Queryable, u: AuthUser, tk: T) {
    await this.authz.assert(u.id, 'support.work', {}, q);
    if (tk.assignee_id !== u.id) {
      const sup = await this.authz.scopeFor(u.id, 'support.supervise', q);
      if (!sup.company) throw new ForbiddenException({ code: tk.assignee_id ? 'ticket_not_yours' : 'claim_first' });
    }
  }

  private async nextNo(q: Queryable) { return `TCK-${String((await q.query(`select nextval('ticket_no_seq') as n`)).rows[0].n).padStart(8, '0')}`; }

  // ---------- creation ----------
  private async checkOrderAccess(q: Queryable, requester: { id: string; type: string }, orderId: string, companyId: string) {
    const o = (await q.query('select id, customer_id, merchant_id from orders where id=$1 and company_id=$2', [orderId, companyId])).rows[0];
    let ok = false;
    if (o) {
      if (requester.type === 'customer') ok = o.customer_id === requester.id;
      else if (requester.type === 'merchant') ok = !!(await q.query('select 1 from merchant_users where user_id=$1 and merchant_id=$2', [requester.id, o.merchant_id])).rowCount;
      else if (requester.type === 'driver') ok = !!(await q.query('select 1 from delivery_assignments where order_id=$1 and driver_id=$2', [orderId, requester.id])).rowCount;
    }
    if (!ok) throw new NotFoundException({ code: 'order_not_found' });
  }

  private async create(q: Queryable, companyId: string, requester: { id: string; type: string }, createdBy: string, channel: string, d: { category: string; subject: string; description: string; orderId?: string; priority?: string }) {
    if (!['customer', 'merchant', 'driver'].includes(requester.type)) throw new BadRequestException({ code: 'invalid_requester' });
    if (d.orderId) await this.checkOrderAccess(q, requester, d.orderId, companyId);
    const open = (await q.query(`select count(*)::int as n from tickets where requester_id=$1 and status not in ('closed','resolved')`, [requester.id])).rows[0].n;
    if (open >= MAX_OPEN_PER_REQUESTER) throw new ConflictException({ code: 'too_many_open_tickets' });
    const no = await this.nextNo(q);
    const tk = (await q.query(
      `insert into tickets(company_id,ticket_no,requester_id,requester_type,order_id,category,priority,subject,description,channel,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [companyId, no, requester.id, requester.type, d.orderId ?? null, d.category, d.priority ?? 'normal', d.subject, d.description, channel, createdBy])).rows[0];
    await this.event(q, tk.id, 'created', null, 'new', createdBy, channel);
    await this.audit.log(q, { companyId, actorId: createdBy, action: 'ticket.created', entityType: 'ticket', entityId: tk.id, after: { ticketNo: no, category: d.category } });
    return tk as T;
  }

  async createOwn(u: AuthUser, d: { category: string; subject: string; description: string; orderId?: string }) {
    return this.db.tx(q => this.create(q, u.companyId, u, u.id, 'app', { ...d, priority: 'normal' })).then(t => this.publicView(t));
  }

  async createForRequester(u: AuthUser, d: { requesterId: string; category: string; subject: string; description: string; orderId?: string; channel?: 'phone' | 'staff' | 'chat'; priority?: string }) {
    await this.authz.assert(u.id, 'support.work');
    return this.db.tx(async q => {
      const r = (await q.query('select id, user_type as type from users where id=$1 and company_id=$2', [d.requesterId, u.companyId])).rows[0];
      if (!r) throw new NotFoundException({ code: 'user_not_found' });
      return this.create(q, u.companyId, r, u.id, d.channel ?? 'staff', d);
    });
  }

  // ---------- requester side ----------
  private publicView(t: T) { const { created_by, ...rest } = t; void created_by; return rest; }

  async listOwn(u: AuthUser) {
    return (await this.db.query(`select id, ticket_no, category, status, subject, created_at, updated_at from tickets where requester_id=$1 order by created_at desc ${pageSql(100)}`, [u.id])).rows;
  }

  private async own(q: Queryable, u: AuthUser, id: string, lock = false) {
    const tk = (await q.query(`select * from tickets where id=$1 and requester_id=$2 ${lock ? 'for update' : ''}`, [id, u.id])).rows[0];
    if (!tk) throw new NotFoundException({ code: 'ticket_not_found' });
    return tk as T;
  }

  async getOwn(u: AuthUser, id: string) {
    const tk = await this.own(this.db, u, id);
    const comments = (await this.db.query(`select id, author_kind, body, created_at from ticket_comments where ticket_id=$1 and not internal order by id`, [id])).rows;
    const events = (await this.db.query(`select kind, to_status, created_at from ticket_events where ticket_id=$1 and kind in ('created','status') order by id`, [id])).rows;
    const refunds = (await this.db.query(`select amount::text, status from refund_requests where ticket_id=$1 order by created_at`, [id])).rows;
    const sat = (await this.db.query('select rating, comment from ticket_satisfaction where ticket_id=$1', [id])).rows[0] ?? null;
    const { assignee_id, created_by, ...pub } = tk; void assignee_id; void created_by;
    return { ...pub, comments, events, refunds, satisfaction: sat };
  }

  async commentOwn(u: AuthUser, id: string, body: string) {
    return this.db.tx(async q => {
      let tk = await this.own(q, u, id, true);
      if (tk.status === 'closed') throw new ConflictException({ code: 'ticket_closed' });
      if (tk.status === 'resolved') {
        const days = await this.settings.getValue<number>(q, u.companyId, 'support.reopen_days');
        if (Date.now() - new Date(tk.resolved_at).getTime() > days * 86400000) throw new ConflictException({ code: 'ticket_closed' });
        tk = await this.move(q, tk, 'in_progress', u.id, 'reopened by requester reply');
      } else if (tk.status === 'waiting_customer') tk = await this.move(q, tk, 'in_progress', u.id, 'requester replied');
      await q.query(`insert into ticket_comments(ticket_id,author_id,author_kind,body) values ($1,$2,'requester',$3)`, [id, u.id, body]);
      await q.query('update tickets set updated_at=now() where id=$1', [id]);
      return { ok: true };
    });
  }

  async rate(u: AuthUser, id: string, rating: number, comment?: string) {
    const tk = await this.own(this.db, u, id);
    if (!['resolved', 'closed'].includes(tk.status)) throw new ConflictException({ code: 'ticket_not_resolved' });
    try { await this.db.query('insert into ticket_satisfaction(ticket_id,requester_id,rating,comment) values ($1,$2,$3,$4)', [id, u.id, rating, comment ?? null]); }
    catch (e: any) { if (e.code === '23505' || String(e.message).includes('duplicate') || String(e.message).includes('unique')) throw new ConflictException({ code: 'already_rated' }); throw e; }
    return { ok: true };
  }

  // ---------- staff side ----------
  async list(u: AuthUser, f: { status?: string; assigneeId?: string; category?: string; priority?: string; q?: string; unassigned?: boolean; limit?: number }) {
    await this.authz.assert(u.id, 'support.read');
    const like = f.q ? `%${f.q.replace(/[\\%_]/g, m => '\\' + m)}%` : null;
    return (await this.db.query(
      `select t.id, t.ticket_no, t.category, t.priority, t.status, t.subject, t.assignee_id, t.requester_type, t.created_at, t.updated_at
         from tickets t where t.company_id=$1 and ($2::text is null or t.status=$2) and ($3::uuid is null or t.assignee_id=$3) and ($4::text is null or t.category=$4)
          and ($5::text is null or t.priority=$5) and ($6::text is null or t.subject ilike $6 escape '\\' or t.ticket_no ilike $6 escape '\\') and (not $7::boolean or t.assignee_id is null)
        order by case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, t.created_at limit $8`,
      [u.companyId, f.status ?? null, f.assigneeId ?? null, f.category ?? null, f.priority ?? null, like, !!f.unassigned, Math.min(f.limit ?? 100, 200)])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'support.read');
    const tk = (await this.db.query('select * from tickets where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!tk) throw new NotFoundException({ code: 'ticket_not_found' });
    const comments = (await this.db.query('select id, author_id, author_kind, internal, body, created_at from ticket_comments where ticket_id=$1 order by id', [id])).rows;
    const events = (await this.db.query('select id, kind, from_status, to_status, actor_id, note, created_at from ticket_events where ticket_id=$1 order by id', [id])).rows;
    const refunds = (await this.db.query('select id, amount::text, reason, status, approval_id from refund_requests where ticket_id=$1 order by created_at', [id])).rows;
    const order = tk.order_id ? (await this.db.query(
      `select o.id, o.order_no, o.status, o.total::text, o.created_at, p.status as payment_status, pc.tracking_no from orders o left join payments p on p.order_id=o.id left join parcels pc on pc.order_id=o.id where o.id=$1`, [tk.order_id])).rows[0] : null;
    const sat = (await this.db.query('select rating, comment from ticket_satisfaction where ticket_id=$1', [id])).rows[0] ?? null;
    return { ...tk, comments, events, refunds, order, satisfaction: sat };
  }

  async claim(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'support.work');
    return this.db.tx(async q => {
      const tk = await this.lock(q, u.companyId, id);
      if (tk.assignee_id && tk.assignee_id !== u.id) throw new ConflictException({ code: 'ticket_taken' });
      if (tk.assignee_id === u.id) return tk;
      const r = tk.status === 'new' ? await this.move(q, tk, 'assigned', u.id, 'claimed', { assignee_id: u.id }) : (await q.query('update tickets set assignee_id=$2, updated_at=now() where id=$1 returning *', [id, u.id])).rows[0];
      await this.event(q, id, 'assigned', null, null, u.id, 'claimed');
      return r;
    });
  }

  async assign(u: AuthUser, id: string, assigneeId: string, reason?: string) {
    await this.authz.assert(u.id, 'support.assign');
    return this.db.tx(async q => {
      const tk = await this.lock(q, u.companyId, id);
      if (tk.status === 'closed') throw new ConflictException({ code: 'ticket_closed' });
      const a = (await q.query(`select id from users where id=$1 and company_id=$2 and user_type='staff' and status='active'`, [assigneeId, u.companyId])).rows[0];
      const can = a && (await this.authz.scopeFor(assigneeId, 'support.work', q)).company;
      if (!can) throw new BadRequestException({ code: 'assignee_not_agent' });
      const to = ['new', 'escalated'].includes(tk.status) ? 'assigned' : tk.status;
      const r = to !== tk.status ? await this.move(q, tk, to, u.id, reason, { assignee_id: assigneeId }) : (await q.query('update tickets set assignee_id=$2, updated_at=now() where id=$1 returning *', [id, assigneeId])).rows[0];
      await this.event(q, id, tk.assignee_id ? 'transferred' : 'assigned', null, null, u.id, `${tk.assignee_id ?? '-'} -> ${assigneeId}${reason ? ': ' + reason : ''}`);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ticket.assigned', entityType: 'ticket', entityId: id, before: { assignee: tk.assignee_id }, after: { assignee: assigneeId }, reason });
      return r;
    });
  }

  async comment(u: AuthUser, id: string, body: string, internal: boolean) {
    return this.db.tx(async q => {
      let tk = await this.lock(q, u.companyId, id);
      if (tk.status === 'closed') throw new ConflictException({ code: 'ticket_closed' });
      await this.mayWork(q, u, tk);
      await q.query(`insert into ticket_comments(ticket_id,author_id,author_kind,internal,body) values ($1,$2,'staff',$3,$4)`, [id, u.id, internal, body]);
      if (!internal) {
        if (!tk.first_response_at) await q.query('update tickets set first_response_at=now() where id=$1', [id]);
        if (['new', 'assigned'].includes(tk.status)) tk = await this.move(q, tk, 'in_progress', u.id, 'first reply');
        await this.notifications.notify(q, tk.requester_id, 'ticket_reply', { ticket: tk.ticket_no });
      }
      await q.query('update tickets set updated_at=now() where id=$1', [id]);
      return { ok: true };
    });
  }

  async setStatus(u: AuthUser, id: string, to: 'in_progress' | 'waiting_customer' | 'escalated' | 'resolved' | 'closed', note?: string) {
    return this.db.tx(async q => {
      const tk = await this.lock(q, u.companyId, id);
      if (to === 'closed') await this.authz.assert(u.id, 'support.supervise', {}, q); else await this.mayWork(q, u, tk);
      if ((to === 'escalated' || to === 'resolved') && (!note || note.trim().length < 5)) throw new BadRequestException({ code: to === 'resolved' ? 'resolution_required' : 'reason_required' });
      const extra: Record<string, unknown> = {};
      if (to === 'resolved') extra.resolution = note;
      if (to === 'escalated' && ['low', 'normal'].includes(tk.priority)) extra.priority = 'high';
      if (to === 'in_progress' && tk.status === 'resolved') await this.authz.assert(u.id, 'support.supervise', {}, q); // reopening is a supervisor decision
      const r = await this.move(q, tk, to, u.id, note, extra);
      if (to === 'resolved') await this.notifications.notify(q, tk.requester_id, 'ticket_resolved', { ticket: tk.ticket_no });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: `ticket.${to}`, entityType: 'ticket', entityId: id, before: { status: tk.status }, after: { status: to }, reason: note });
      return r;
    });
  }

  async setPriority(u: AuthUser, id: string, priority: string) {
    return this.db.tx(async q => {
      const tk = await this.lock(q, u.companyId, id); await this.mayWork(q, u, tk);
      await q.query('update tickets set priority=$2, updated_at=now() where id=$1', [id, priority]);
      await this.event(q, id, 'priority', null, null, u.id, `${tk.priority} -> ${priority}`);
      return { priority };
    });
  }

  // ---------- refunds (decision only) ----------
  async requestRefund(u: AuthUser, id: string, d: { amount: number; reason: string }) {
    await this.authz.assert(u.id, 'support.refund.request');
    return this.db.tx(async q => {
      const tk = await this.lock(q, u.companyId, id); await this.mayWork(q, u, tk);
      if (!tk.order_id) throw new BadRequestException({ code: 'ticket_has_no_order' });
      const o = (await q.query(`select o.total, p.status as pay from orders o join payments p on p.order_id=o.id where o.id=$1`, [tk.order_id])).rows[0];
      if (!o || o.pay !== 'collected') throw new ConflictException({ code: 'nothing_to_refund' }); // money was never collected
      const already = (await q.query(`select coalesce(sum(amount),0)::text as s from refund_requests where order_id=$1 and status in ('pending','approved')`, [tk.order_id])).rows[0].s;
      const cents = toCents(d.amount);
      if (cents <= 0 || cents + toCents(already) > toCents(o.total)) throw new BadRequestException({ code: 'refund_exceeds_order', maximum: fromCents(toCents(o.total) - toCents(already)) });
      const rr = (await q.query(`insert into refund_requests(company_id,ticket_id,order_id,amount,reason,requested_by) values ($1,$2,$3,$4,$5,$6) returning *`, [u.companyId, id, tk.order_id, fromCents(cents), d.reason, u.id])).rows[0];
      const req = await this.approvals.request(q, u, REFUND, { refundId: rr.id, ticketId: id, orderId: tk.order_id }, { amount: cents / 100, reason: d.reason });
      await q.query('update refund_requests set approval_id=$2 where id=$1', [rr.id, req.id]);
      await this.event(q, id, 'refund_requested', null, null, u.id, `${fromCents(cents)} DZD`);
      return { refundId: rr.id, approvalId: req.id };
    });
  }

  // ---------- metrics ----------
  async metrics(u: AuthUser, from: string, to: string) {
    await this.authz.assert(u.id, 'support.supervise');
    const p = [u.companyId, from, to];
    const byStatus = (await this.db.query(`select status, count(*)::int as n from tickets where company_id=$1 and created_at >= $2 and created_at < $3 group by status order by status`, p)).rows;
    const byCategory = (await this.db.query(`select category, count(*)::int as n from tickets where company_id=$1 and created_at >= $2 and created_at < $3 group by category order by n desc, category`, p)).rows;
    const times = (await this.db.query(
      `select count(*)::int as total,
              round(avg(extract(epoch from (first_response_at - created_at))/60) filter (where first_response_at is not null))::int as avg_first_response_min,
              round(avg(extract(epoch from (resolved_at - created_at))/3600) filter (where resolved_at is not null), 1)::float as avg_resolution_hours
         from tickets where company_id=$1 and created_at >= $2 and created_at < $3`, p)).rows[0];
    const csat = (await this.db.query(
      `select round(avg(s.rating),2)::float as avg_rating, count(*)::int as responses from ticket_satisfaction s join tickets t on t.id=s.ticket_id where t.company_id=$1 and t.created_at >= $2 and t.created_at < $3`, p)).rows[0];
    const byAgent = (await this.db.query(
      `select t.assignee_id as agent_id, count(*)::int as tickets, count(*) filter (where t.status in ('resolved','closed'))::int as resolved,
              round(avg(s.rating),2)::float as avg_rating from tickets t left join ticket_satisfaction s on s.ticket_id=t.id
        where t.company_id=$1 and t.created_at >= $2 and t.created_at < $3 and t.assignee_id is not null group by t.assignee_id order by tickets desc`, p)).rows;
    return { period: { from, to }, ...times, byStatus, byCategory, satisfaction: csat, byAgent };
  }
}
