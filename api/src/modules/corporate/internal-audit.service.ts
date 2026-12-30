import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { localDate } from '../../common/zoned';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

export const FINDING_ACCEPTANCE = 'finding_acceptance';

/**
 * Internal audit: engagements, findings, corrective actions.
 * Independence rules enforced in code: the auditor who raised a finding does not own its fix, the person responsible for the area (the auditee) never closes
 * the finding, and an action is verified by someone other than its owner. A finding's wording and severity are frozen by the database once raised.
 */
@Injectable()
export class InternalAuditService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService,
    private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  onModuleInit() {
    this.approvals.register(FINDING_ACCEPTANCE,
      async (q, req) => { const r = await q.query(`update ia_findings set status='accepted', closed_at=now() where id=$1 and status='open' returning id`, [(req.payload as any).findingId]); if (!r.rowCount) throw new Error('finding is no longer open'); },
      undefined,
      async (q, req, actorId) => { // the auditee cannot accept the risk of their own finding
        const f = (await q.query('select auditee_id from ia_findings where id=$1', [(req.payload as any).findingId])).rows[0];
        if (f?.auditee_id === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
  }

  async createEngagement(u: AuthUser, d: { title: string; scope: string; leadId?: string; plannedStart: string; plannedEnd: string }) {
    await this.authz.assert(u.id, 'ia.manage');
    if (d.plannedEnd < d.plannedStart) throw new BadRequestException({ code: 'contract_dates_invalid' });
    return this.db.tx(async q => {
      const lead = d.leadId ?? u.id;
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [lead, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const no = `IA-${String((await q.query(`select nextval('ia_no_seq') as n`)).rows[0].n).padStart(4, '0')}`;
      const e = (await q.query('insert into ia_engagements(company_id,ref_no,title,scope,lead_id,planned_start,planned_end,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [u.companyId, no, d.title, d.scope, lead, d.plannedStart, d.plannedEnd, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ia.engagement_created', entityType: 'ia_engagement', entityId: e.id, after: { refNo: no } });
      return { id: e.id, refNo: no, status: 'planned' };
    });
  }

  private async engagement(q: Queryable, u: AuthUser, id: string) {
    const e = (await q.query('select * from ia_engagements where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!e) throw new NotFoundException({ code: 'engagement_not_found' });
    return e;
  }

  /** planned -> fieldwork -> reporting -> closed. Closing needs every finding closed or accepted. */
  async advance(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'ia.manage');
    return this.db.tx(async q => {
      const e = await this.engagement(q, u, id);
      const next: Record<string, string> = { planned: 'fieldwork', fieldwork: 'reporting', reporting: 'closed' };
      if (!next[e.status]) throw new ConflictException({ code: 'engagement_closed' });
      if (next[e.status] === 'closed' && (await q.query(`select 1 from ia_findings where engagement_id=$1 and status='open'`, [id])).rowCount) throw new ConflictException({ code: 'findings_open' });
      await q.query('update ia_engagements set status=$2 where id=$1', [id, next[e.status]]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ia.engagement_advanced', entityType: 'ia_engagement', entityId: id, before: { status: e.status }, after: { status: next[e.status] } });
      return { id, status: next[e.status] };
    });
  }

  async raiseFinding(u: AuthUser, engagementId: string, d: { title: string; description: string; severity: string; auditeeId: string }) {
    await this.authz.assert(u.id, 'ia.manage');
    return this.db.tx(async q => {
      const e = await this.engagement(q, u, engagementId);
      if (!['fieldwork', 'reporting'].includes(e.status)) throw new ConflictException({ code: 'engagement_not_active', status: e.status });
      if (d.auditeeId === u.id) throw new ForbiddenException({ code: 'separation_of_duties' }); // an auditor cannot be their own auditee
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [d.auditeeId, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const n = (await q.query('select coalesce(max(finding_no),0)+1 as n from ia_findings where engagement_id=$1', [engagementId])).rows[0].n;
      const f = (await q.query('insert into ia_findings(engagement_id,finding_no,title,description,severity,auditee_id,raised_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [engagementId, n, d.title, d.description, d.severity, d.auditeeId, u.id])).rows[0];
      await this.notifications.notify(q, d.auditeeId, 'ia_finding_raised', { ref: `${e.ref_no}-${n}`, title: d.title });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ia.finding_raised', entityType: 'ia_finding', entityId: f.id, after: { ref: `${e.ref_no}-${n}`, severity: d.severity, auditeeId: d.auditeeId } });
      return { id: f.id, ref: `${e.ref_no}-${n}` };
    });
  }

  private async finding(q: Queryable, u: AuthUser, id: string) {
    const f = (await q.query('select f.*, e.company_id, e.ref_no from ia_findings f join ia_engagements e on e.id=f.engagement_id where f.id=$1 for update of f', [id])).rows[0];
    if (!f || f.company_id !== u.companyId) throw new NotFoundException({ code: 'finding_not_found' });
    return f;
  }

  /** Only the person responsible for the audited area answers. */
  async respond(u: AuthUser, id: string, response: string) {
    return this.db.tx(async q => {
      const f = await this.finding(q, u, id);
      if (f.auditee_id !== u.id) throw new ForbiddenException({ code: 'not_the_auditee' });
      if (f.status !== 'open') throw new ConflictException({ code: 'finding_not_open' });
      await q.query('update ia_findings set management_response=$2 where id=$1', [id, response]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ia.finding_response', entityType: 'ia_finding', entityId: id, reason: response });
      return { id };
    });
  }

  async addAction(u: AuthUser, findingId: string, d: { action: string; ownerId: string; dueOn: string }) {
    await this.authz.assert(u.id, 'ia.manage');
    return this.db.tx(async q => {
      const f = await this.finding(q, u, findingId);
      if (f.status !== 'open') throw new ConflictException({ code: 'finding_not_open' });
      if (d.ownerId === f.raised_by) throw new ForbiddenException({ code: 'separation_of_duties' }); // the auditor does not fix their own finding
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [d.ownerId, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const a = (await q.query('insert into ia_actions(finding_id,action,owner_id,due_on,created_by) values ($1,$2,$3,$4,$5) returning id', [findingId, d.action, d.ownerId, d.dueOn, u.id])).rows[0];
      await this.notifications.notify(q, d.ownerId, 'ia_action_assigned', { ref: f.ref_no, date: d.dueOn });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ia.action_added', entityType: 'ia_finding', entityId: findingId, after: { actionId: a.id, ownerId: d.ownerId, dueOn: d.dueOn } });
      return { id: a.id };
    });
  }

  private async action(q: Queryable, u: AuthUser, id: string) {
    const a = (await q.query('select a.*, f.auditee_id, f.raised_by, f.status as finding_status, e.company_id from ia_actions a join ia_findings f on f.id=a.finding_id join ia_engagements e on e.id=f.engagement_id where a.id=$1 for update of a', [id])).rows[0];
    if (!a || a.company_id !== u.companyId) throw new NotFoundException({ code: 'action_not_found' });
    return a;
  }

  async completeAction(u: AuthUser, id: string, note: string) {
    return this.db.tx(async q => {
      const a = await this.action(q, u, id);
      if (a.owner_id !== u.id) throw new ForbiddenException({ code: 'not_the_action_owner' });
      if (!['open', 'reopened'].includes(a.status)) throw new ConflictException({ code: 'action_not_open' });
      await q.query(`update ia_actions set status='done', done_at=now(), done_note=$2 where id=$1`, [id, note]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ia.action_done', entityType: 'ia_finding', entityId: a.finding_id, after: { actionId: id }, reason: note });
      return { id, status: 'done' };
    });
  }

  /** An auditor checks the evidence. Rejecting sends the action back to its owner. The owner can never verify their own action. */
  async verifyAction(u: AuthUser, id: string, d: { accept: boolean; note: string }) {
    await this.authz.assert(u.id, 'ia.manage');
    return this.db.tx(async q => {
      const a = await this.action(q, u, id);
      if (a.status !== 'done') throw new ConflictException({ code: 'action_not_done' });
      if (a.owner_id === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      if (d.accept) await q.query(`update ia_actions set status='verified', verified_by=$2, verified_at=now() where id=$1`, [id, u.id]);
      else { await q.query(`update ia_actions set status='reopened', done_at=null where id=$1`, [id]); await this.notifications.notify(q, a.owner_id, 'ia_action_reopened', { date: String(a.due_on).slice(0, 10) }); }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: d.accept ? 'ia.action_verified' : 'ia.action_reopened', entityType: 'ia_finding', entityId: a.finding_id, after: { actionId: id }, reason: d.note });
      return { id, status: d.accept ? 'verified' : 'reopened' };
    });
  }

  /** Closing needs at least one action, all verified, and a closer who is neither the auditee nor an owner of one of the actions. */
  async closeFinding(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'ia.manage');
    return this.db.tx(async q => {
      const f = await this.finding(q, u, id);
      if (f.status !== 'open') throw new ConflictException({ code: 'finding_not_open' });
      const acts = (await q.query('select status, owner_id from ia_actions where finding_id=$1', [id])).rows;
      if (!acts.length || acts.some((a: any) => a.status !== 'verified')) throw new ConflictException({ code: 'actions_not_verified' });
      if (f.auditee_id === u.id || acts.some((a: any) => a.owner_id === u.id)) throw new ForbiddenException({ code: 'separation_of_duties' });
      await q.query(`update ia_findings set status='closed', closed_by=$2, closed_at=now() where id=$1`, [id, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'ia.finding_closed', entityType: 'ia_finding', entityId: id });
      return { id, status: 'closed' };
    });
  }

  /** Management may choose to live with a finding. That is a decision by someone with the acceptance permission, never the auditee. */
  async requestAcceptance(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'ia.manage');
    return this.db.tx(async q => {
      const f = await this.finding(q, u, id);
      if (f.status !== 'open') throw new ConflictException({ code: 'finding_not_open' });
      if ((await q.query(`select 1 from approval_requests where type=$1 and status='pending' and payload->>'findingId'=$2`, [FINDING_ACCEPTANCE, id])).rowCount) throw new ConflictException({ code: 'acceptance_pending' });
      const req = await this.approvals.request(q, u, FINDING_ACCEPTANCE, { findingId: id }, { reason: `${f.ref_no} (${f.severity}): ${reason}`.slice(0, 300) });
      return { id, approvalId: req.id };
    });
  }

  async listEngagements(u: AuthUser) {
    await this.authz.assertAny(u.id, 'ia.read');
    return (await this.db.query(`select e.id, e.ref_no, e.title, e.status, e.lead_id, e.planned_start, e.planned_end, (select count(*)::int from ia_findings f where f.engagement_id=e.id) as findings, (select count(*)::int from ia_findings f where f.engagement_id=e.id and f.status='open') as open_findings from ia_engagements e where e.company_id=$1 order by e.created_at desc ${pageSql(200)}`, [u.companyId])).rows;
  }

  async getEngagement(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'ia.read');
    const e = (await this.db.query('select * from ia_engagements where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!e) throw new NotFoundException({ code: 'engagement_not_found' });
    e.findings = (await this.db.query('select id, finding_no, title, description, severity, status, auditee_id, management_response, raised_by, closed_by, closed_at from ia_findings where engagement_id=$1 order by finding_no', [id])).rows;
    for (const f of e.findings) f.actions = (await this.db.query('select id, action, owner_id, due_on, status, done_note, verified_by from ia_actions where finding_id=$1 order by due_on', [f.id])).rows;
    return e;
  }

  /** What the signed-in person must answer or do: open findings where they are the auditee, open actions they own. No audit permission needed. */
  async mine(u: AuthUser) {
    const findings = (await this.db.query(`select f.id, f.finding_no, f.title, f.description, f.severity, f.status, f.management_response, e.ref_no from ia_findings f join ia_engagements e on e.id=f.engagement_id
      where e.company_id=$1 and f.auditee_id=$2 and f.status='open' order by f.finding_no`, [u.companyId, u.id])).rows;
    const actions = (await this.db.query(`select a.id, a.action, a.due_on, a.status, f.finding_no, e.ref_no from ia_actions a join ia_findings f on f.id=a.finding_id join ia_engagements e on e.id=f.engagement_id
      where e.company_id=$1 and a.owner_id=$2 and a.status in ('open','reopened') order by a.due_on`, [u.companyId, u.id])).rows;
    return { findings, actions };
  }

  async overdueActions(u: AuthUser) {
    await this.authz.assertAny(u.id, 'ia.read');
    const today = localDate(new Date(), await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone'));
    return (await this.db.query(`select a.id, e.ref_no, f.finding_no, f.severity, a.action, a.owner_id, a.due_on, ($2::date - a.due_on) as days_late from ia_actions a join ia_findings f on f.id=a.finding_id join ia_engagements e on e.id=f.engagement_id
      where e.company_id=$1 and f.status='open' and a.status in ('open','reopened') and a.due_on < $2::date order by a.due_on`, [u.companyId, today])).rows;
  }
}
