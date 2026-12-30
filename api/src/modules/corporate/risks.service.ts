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

export const RISK_ACCEPTANCE = 'risk_acceptance';

/**
 * Risk register. Score = likelihood x impact on a 1-5 scale. Every reassessment is kept. Accepting a risk is a decision by someone other than its owner,
 * and it lapses automatically if the risk is later reassessed upward.
 */
@Injectable()
export class RisksService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService,
    private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  onModuleInit() {
    this.approvals.register(RISK_ACCEPTANCE,
      async (q, req) => {
        const by = (await q.query(`select decided_by from approval_steps where request_id=$1 and decision='approved' order by level desc limit 1`, [req.id])).rows[0]?.decided_by ?? null;
        const r = await q.query(`update risks set status='accepted', accepted_by=$2, accepted_at=now(), acceptance_approval_id=$3 where id=$1 and status='open' returning id`, [(req.payload as any).riskId, by, req.id]);
        if (!r.rowCount) throw new Error('risk is no longer open');
      }, undefined,
      async (q, req, actorId) => { // the owner of a risk cannot accept it
        const r = (await q.query('select owner_id from risks where id=$1', [(req.payload as any).riskId])).rows[0];
        if (r?.owner_id === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
  }

  async create(u: AuthUser, d: { title: string; description?: string; category: string; ownerId?: string; likelihood: number; impact: number }) {
    await this.authz.assert(u.id, 'risks.manage');
    return this.db.tx(async q => {
      const owner = d.ownerId ?? u.id;
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [owner, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const no = `RK-${String((await q.query(`select nextval('risk_no_seq') as n`)).rows[0].n).padStart(4, '0')}`;
      const r = (await q.query('insert into risks(company_id,risk_no,title,description,category,owner_id,likelihood,impact,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id, score', [u.companyId, no, d.title, d.description ?? null, d.category, owner, d.likelihood, d.impact, u.id])).rows[0];
      await q.query(`insert into risk_reviews(risk_id,likelihood,impact,note,reviewed_by) values ($1,$2,$3,'Initial assessment',$4)`, [r.id, d.likelihood, d.impact, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'risk.created', entityType: 'risk', entityId: r.id, after: { riskNo: no, score: r.score } });
      return { id: r.id, riskNo: no, score: r.score };
    });
  }

  private async lock(q: Queryable, u: AuthUser, id: string) {
    const r = (await q.query('select * from risks where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!r) throw new NotFoundException({ code: 'risk_not_found' });
    return r;
  }

  async reassess(u: AuthUser, id: string, d: { likelihood: number; impact: number; note: string }) {
    await this.authz.assert(u.id, 'risks.manage');
    return this.db.tx(async q => {
      const r = await this.lock(q, u, id);
      if (r.status === 'closed') throw new ConflictException({ code: 'risk_closed' });
      const after = (await q.query('update risks set likelihood=$2, impact=$3 where id=$1 returning score', [id, d.likelihood, d.impact])).rows[0].score as number;
      await q.query('insert into risk_reviews(risk_id,likelihood,impact,note,reviewed_by) values ($1,$2,$3,$4,$5)', [id, d.likelihood, d.impact, d.note, u.id]);
      const lapsed = r.status === 'accepted' && after > r.score; // an acceptance covered the old score, not a worse one
      if (lapsed) await q.query(`update risks set status='open', accepted_by=null, accepted_at=null where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: lapsed ? 'risk.acceptance_lapsed' : 'risk.reassessed', entityType: 'risk', entityId: id, before: { score: r.score }, after: { score: after }, reason: d.note });
      return { id, score: after, status: lapsed ? 'open' : r.status, acceptanceLapsed: lapsed };
    });
  }

  async addTreatment(u: AuthUser, id: string, d: { action: string; ownerId: string; dueOn: string }) {
    await this.authz.assert(u.id, 'risks.manage');
    return this.db.tx(async q => {
      const r = await this.lock(q, u, id);
      if (r.status === 'closed') throw new ConflictException({ code: 'risk_closed' });
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [d.ownerId, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const t = (await q.query('insert into risk_treatments(risk_id,action,owner_id,due_on,created_by) values ($1,$2,$3,$4,$5) returning id', [id, d.action, d.ownerId, d.dueOn, u.id])).rows[0];
      await this.notifications.notify(q, d.ownerId, 'risk_treatment_assigned', { risk: r.title, date: d.dueOn });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'risk.treatment_added', entityType: 'risk', entityId: id, after: { treatmentId: t.id, ownerId: d.ownerId, dueOn: d.dueOn } });
      return { id: t.id };
    });
  }

  /** The treatment's owner (or a risk manager) says it is done. */
  async completeTreatment(u: AuthUser, treatmentId: string, note: string) {
    return this.db.tx(async q => {
      const t = (await q.query('select t.*, r.company_id from risk_treatments t join risks r on r.id=t.risk_id where t.id=$1 for update of t', [treatmentId])).rows[0];
      if (!t || t.company_id !== u.companyId) throw new NotFoundException({ code: 'treatment_not_found' });
      if (t.owner_id !== u.id) await this.authz.assert(u.id, 'risks.manage', {}, q);
      if (t.status === 'done') throw new ConflictException({ code: 'treatment_done' });
      await q.query(`update risk_treatments set status='done', completed_at=now(), completion_note=$2 where id=$1`, [treatmentId, note]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'risk.treatment_done', entityType: 'risk', entityId: t.risk_id, after: { treatmentId }, reason: note });
      return { id: treatmentId, status: 'done' };
    });
  }

  async requestAcceptance(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'risks.manage');
    return this.db.tx(async q => {
      const r = await this.lock(q, u, id);
      if (r.status !== 'open') throw new ConflictException({ code: 'risk_not_open' });
      if ((await q.query(`select 1 from approval_requests where type=$1 and status='pending' and payload->>'riskId'=$2`, [RISK_ACCEPTANCE, id])).rowCount) throw new ConflictException({ code: 'acceptance_pending' });
      const req = await this.approvals.request(q, u, RISK_ACCEPTANCE, { riskId: id }, { reason: `${r.risk_no} (score ${r.score}): ${reason}`.slice(0, 300) });
      return { id, approvalId: req.id };
    });
  }

  async close(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'risks.manage');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const r = await this.lock(q, u, id);
      if (r.status === 'closed') throw new ConflictException({ code: 'risk_closed' });
      if ((await q.query(`select 1 from risk_treatments where risk_id=$1 and status='open'`, [id])).rowCount) throw new ConflictException({ code: 'treatments_open' });
      await q.query(`update risks set status='closed', closed_reason=$2 where id=$1`, [id, reason]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'risk.closed', entityType: 'risk', entityId: id, reason });
      return { id, status: 'closed' };
    });
  }

  async list(u: AuthUser, f: { status?: string; category?: string; high?: boolean } = {}) {
    await this.authz.assertAny(u.id, 'risks.read');
    const high = await this.settings.getValue<number>(this.db, u.companyId, 'risk.high_score');
    return (await this.db.query(`select id, risk_no, title, category, owner_id, likelihood, impact, score, status, (score >= $2) as high from risks where company_id=$1 and ($3::text is null or status=$3) and ($4::text is null or category=$4) and ($5::boolean = false or score >= $2) order by score desc, risk_no ${pageSql(500)}`,
      [u.companyId, high, f.status ?? null, f.category ?? null, !!f.high])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'risks.read');
    const r = (await this.db.query('select * from risks where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!r) throw new NotFoundException({ code: 'risk_not_found' });
    r.reviews = (await this.db.query('select likelihood, impact, note, reviewed_by, created_at from risk_reviews where risk_id=$1 order by created_at, id', [id])).rows;
    r.treatments = (await this.db.query('select id, action, owner_id, due_on, status, completed_at, completion_note from risk_treatments where risk_id=$1 order by due_on', [id])).rows;
    return r;
  }

  /** 5x5 grid of live risks (open or accepted) with the ids in each cell, so the numbers can be traced. */
  async heatmap(u: AuthUser) {
    await this.authz.assertAny(u.id, 'risks.read');
    const rows = (await this.db.query(`select likelihood, impact, count(*)::int as n, array_agg(risk_no order by risk_no) as risks from risks where company_id=$1 and status in ('open','accepted') group by likelihood, impact`, [u.companyId])).rows;
    return { scale: '1-5 likelihood x 1-5 impact', cells: rows };
  }

  async overdueTreatments(u: AuthUser) {
    await this.authz.assertAny(u.id, 'risks.read');
    const today = localDate(new Date(), await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone'));
    return (await this.db.query(`select t.id, r.risk_no, r.title, t.action, t.owner_id, t.due_on, ($2::date - t.due_on) as days_late from risk_treatments t join risks r on r.id=t.risk_id where r.company_id=$1 and t.status='open' and r.status <> 'closed' and t.due_on < $2::date order by t.due_on`, [u.companyId, today])).rows;
  }
}
