import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

export const IT_CHANGE = 'it_change';

/**
 * IT change control. Every change, including emergencies, needs a rollback plan and an approval by someone other than the requester.
 * Work can start only when approved and only inside its window; an emergency change must be reviewed afterwards by someone who did not implement it.
 * A failed change stays on record as failed.
 */
@Injectable()
export class ItChangesService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService) {}

  onModuleInit() {
    this.approvals.register(IT_CHANGE,
      async (q, req) => { const r = await q.query(`update it_changes set status='approved' where id=$1 and status='pending_approval' returning id`, [(req.payload as any).changeId]); if (!r.rowCount) throw new Error('change is no longer pending'); },
      async (q, req) => { await q.query(`update it_changes set status='rejected' where id=$1 and status='pending_approval'`, [(req.payload as any).changeId]); });
  }

  async create(u: AuthUser, d: { title: string; description: string; kind: string; riskLevel: string; plan: string; rollbackPlan: string; windowStart: string; windowEnd: string }) {
    await this.authz.assert(u.id, 'it.change.manage');
    if (new Date(d.windowEnd) <= new Date(d.windowStart)) throw new BadRequestException({ code: 'window_invalid' });
    return this.db.tx(async q => {
      const no = `CHG-${String((await q.query(`select nextval('it_change_no_seq') as n`)).rows[0].n).padStart(5, '0')}`;
      const c = (await q.query(`insert into it_changes(company_id,change_no,title,description,kind,risk_level,plan,rollback_plan,window_start,window_end,requested_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
        [u.companyId, no, d.title, d.description, d.kind, d.riskLevel, d.plan, d.rollbackPlan, d.windowStart, d.windowEnd, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.change_created', entityType: 'it_change', entityId: c.id, after: { changeNo: no, kind: d.kind, risk: d.riskLevel } });
      return { id: c.id, changeNo: no, status: 'draft' };
    });
  }

  private async load(q: Queryable, u: AuthUser, id: string) {
    const c = (await q.query('select * from it_changes where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!c) throw new NotFoundException({ code: 'change_not_found' });
    return c;
  }

  async submit(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'it.change.manage');
    return this.db.tx(async q => {
      const c = await this.load(q, u, id);
      if (c.status !== 'draft') throw new ConflictException({ code: 'change_not_draft' });
      const req = await this.approvals.request(q, u, IT_CHANGE, { changeId: id }, { reason: `${c.change_no} (${c.kind}, ${c.risk_level} risk): ${c.title}`.slice(0, 300) });
      await q.query(`update it_changes set status='pending_approval', approval_id=$2 where id=$1`, [id, req.id]);
      return { id, status: 'pending_approval', approvalId: req.id };
    });
  }

  /** Starts the work. Not before the window opens and not after it closed: a late change needs a new request. */
  async start(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'it.change.manage');
    return this.db.tx(async q => {
      const c = await this.load(q, u, id);
      if (c.status !== 'approved') throw new ConflictException({ code: 'change_not_approved', status: c.status });
      const now = new Date();
      if (now < new Date(c.window_start)) throw new ConflictException({ code: 'change_window_not_open' });
      if (now > new Date(c.window_end)) throw new ConflictException({ code: 'change_window_closed' });
      await q.query(`update it_changes set status='implementing', implemented_by=$2, started_at=$3 where id=$1`, [id, u.id, now]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.change_started', entityType: 'it_change', entityId: id });
      return { id, status: 'implementing' };
    });
  }

  async finish(u: AuthUser, id: string, d: { success: boolean; note: string }) {
    await this.authz.assert(u.id, 'it.change.manage');
    return this.db.tx(async q => {
      const c = await this.load(q, u, id);
      if (c.status !== 'implementing') throw new ConflictException({ code: 'change_not_implementing', status: c.status });
      if (c.implemented_by !== u.id) throw new ForbiddenException({ code: 'not_the_implementer' });
      const status = d.success ? 'completed' : 'failed';
      await q.query('update it_changes set status=$2, finished_at=$3, outcome_note=$4 where id=$1', [id, status, new Date(), d.note]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: `it.change_${status}`, entityType: 'it_change', entityId: id, reason: d.note });
      return { id, status, reviewRequired: c.kind === 'emergency' };
    });
  }

  /** Emergency changes skip nothing but speed; afterwards someone who did not do the work looks at what happened. */
  async review(u: AuthUser, id: string, note: string) {
    await this.authz.assert(u.id, 'it.change.approve');
    return this.db.tx(async q => {
      const c = await this.load(q, u, id);
      if (c.kind !== 'emergency') throw new ConflictException({ code: 'review_only_emergency' });
      if (!['completed', 'failed'].includes(c.status)) throw new ConflictException({ code: 'change_not_finished' });
      if (c.reviewed_at) throw new ConflictException({ code: 'change_already_reviewed' });
      if (c.implemented_by === u.id || c.requested_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      await q.query('update it_changes set review_note=$2, reviewed_by=$3, reviewed_at=$4 where id=$1', [id, note, u.id, new Date()]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.change_reviewed', entityType: 'it_change', entityId: id, reason: note });
      return { id, reviewed: true };
    });
  }

  async cancel(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'it.change.manage');
    return this.db.tx(async q => {
      const c = await this.load(q, u, id);
      if (!['draft', 'approved'].includes(c.status)) throw new ConflictException({ code: 'change_locked', status: c.status });
      await q.query(`update it_changes set status='cancelled' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'it.change_cancelled', entityType: 'it_change', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }

  async list(u: AuthUser, status?: string) {
    await this.authz.assertAny(u.id, 'it.read');
    return (await this.db.query(`select id, change_no, title, kind, risk_level, status, window_start, window_end, requested_by, implemented_by, reviewed_at from it_changes where company_id=$1 and ($2::text is null or status=$2) order by created_at desc ${pageSql(300)}`, [u.companyId, status ?? null])).rows;
  }
  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'it.read');
    const c = (await this.db.query('select * from it_changes where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!c) throw new NotFoundException({ code: 'change_not_found' });
    c.tickets = (await this.db.query('select id, ticket_no, title, status from it_tickets where change_id=$1', [id])).rows;
    return c;
  }
  /** Emergency changes that finished without a review: the list the IT manager must clear. */
  async reviewsDue(u: AuthUser) {
    await this.authz.assertAny(u.id, 'it.read');
    return (await this.db.query(`select id, change_no, title, status, finished_at from it_changes where company_id=$1 and kind='emergency' and status in ('completed','failed') and reviewed_at is null order by finished_at`, [u.companyId])).rows;
  }
}
