import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

export const POLICY_PUBLICATION = 'policy_publication';

/**
 * Company policies. A version's wording is frozen once it is submitted, publishing needs a person other than the author, and every staff member's
 * acknowledgment is kept permanently per version, so a new version asks everyone again.
 */
@Injectable()
export class PoliciesService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService) {}

  onModuleInit() {
    this.approvals.register(POLICY_PUBLICATION,
      async (q, req) => {
        const { policyId, versionNo } = req.payload as any;
        const r = await q.query(`update policy_versions set status='published', published_at=now() where policy_id=$1 and version_no=$2 and status='pending_approval' returning id`, [policyId, versionNo]);
        if (!r.rowCount) throw new Error('version is no longer pending');
        await q.query(`update policy_versions set status='superseded' where policy_id=$1 and status='published' and version_no <> $2`, [policyId, versionNo]);
        await q.query('update policies set current_version=$2 where id=$1', [policyId, versionNo]);
      },
      async (q, req) => { const { policyId, versionNo } = req.payload as any; await q.query(`update policy_versions set status='rejected' where policy_id=$1 and version_no=$2 and status='pending_approval'`, [policyId, versionNo]); },
      async (q, req, actorId) => { // the author of the wording cannot publish it
        const { policyId, versionNo } = req.payload as any;
        const v = (await q.query('select created_by from policy_versions where policy_id=$1 and version_no=$2', [policyId, versionNo])).rows[0];
        if (v?.created_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
  }

  async create(u: AuthUser, d: { title: string; category: string; ownerId?: string; mandatory?: boolean; summary: string; body: string }) {
    await this.authz.assert(u.id, 'governance.manage');
    return this.db.tx(async q => {
      const owner = d.ownerId ?? u.id;
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [owner, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      if ((await q.query('select 1 from policies where company_id=$1 and title=$2', [u.companyId, d.title])).rowCount) throw new ConflictException({ code: 'policy_exists' });
      const no = `POL-${String((await q.query(`select nextval('policy_no_seq') as n`)).rows[0].n).padStart(4, '0')}`;
      const p = (await q.query('insert into policies(company_id,policy_no,title,category,owner_id,mandatory,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [u.companyId, no, d.title, d.category, owner, d.mandatory ?? true, u.id])).rows[0];
      await q.query('insert into policy_versions(policy_id,version_no,summary,body,created_by) values ($1,1,$2,$3,$4)', [p.id, d.summary, d.body, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'policy.created', entityType: 'policy', entityId: p.id, after: { policyNo: no, title: d.title } });
      return { id: p.id, policyNo: no, version: 1, status: 'draft' };
    });
  }

  private async policy(q: Queryable, u: AuthUser, id: string, lock = false) {
    const p = (await q.query(`select * from policies where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!p) throw new NotFoundException({ code: 'policy_not_found' });
    return p;
  }

  /** Starts the next version as a draft while the current published one stays in force. */
  async newVersion(u: AuthUser, id: string, d: { summary: string; body: string }) {
    await this.authz.assert(u.id, 'governance.manage');
    return this.db.tx(async q => {
      await this.policy(q, u, id, true);
      if ((await q.query(`select 1 from policy_versions where policy_id=$1 and status in ('draft','pending_approval')`, [id])).rowCount) throw new ConflictException({ code: 'policy_version_open' });
      const n = (await q.query('select coalesce(max(version_no),0)+1 as n from policy_versions where policy_id=$1', [id])).rows[0].n;
      await q.query('insert into policy_versions(policy_id,version_no,summary,body,created_by) values ($1,$2,$3,$4,$5)', [id, n, d.summary, d.body, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'policy.version_drafted', entityType: 'policy', entityId: id, after: { version: n } });
      return { id, version: n, status: 'draft' };
    });
  }

  async editDraft(u: AuthUser, id: string, d: { summary?: string; body?: string }) {
    await this.authz.assert(u.id, 'governance.manage');
    return this.db.tx(async q => {
      await this.policy(q, u, id, true);
      const v = (await q.query(`select * from policy_versions where policy_id=$1 and status='draft' for update`, [id])).rows[0];
      if (!v) throw new ConflictException({ code: 'no_draft_version' });
      await q.query('update policy_versions set summary=$2, body=$3 where id=$1', [v.id, d.summary ?? v.summary, d.body ?? v.body]);
      return { id, version: v.version_no };
    });
  }

  async submit(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'governance.manage');
    return this.db.tx(async q => {
      const p = await this.policy(q, u, id, true);
      const v = (await q.query(`select * from policy_versions where policy_id=$1 and status='draft' for update`, [id])).rows[0];
      if (!v) throw new ConflictException({ code: 'no_draft_version' });
      const req = await this.approvals.request(q, u, POLICY_PUBLICATION, { policyId: id, versionNo: v.version_no }, { reason: `${p.policy_no} v${v.version_no}: ${v.summary}`.slice(0, 300) });
      await q.query(`update policy_versions set status='pending_approval', approval_id=$2 where id=$1`, [v.id, req.id]);
      return { id, version: v.version_no, status: 'pending_approval', approvalId: req.id };
    });
  }

  /** Any staff member may read the version in force. */
  async read(u: AuthUser, id: string) {
    const p = await this.policy(this.db, u, id);
    if (p.current_version === null) throw new NotFoundException({ code: 'policy_not_found' });
    const v = (await this.db.query('select version_no, summary, body, published_at from policy_versions where policy_id=$1 and version_no=$2', [id, p.current_version])).rows[0];
    const ack = (await this.db.query('select acknowledged_at from policy_acknowledgments where policy_id=$1 and version_no=$2 and user_id=$3', [id, p.current_version, u.id])).rows[0];
    return { id, policyNo: p.policy_no, title: p.title, mandatory: p.mandatory, ...v, acknowledgedAt: ack?.acknowledged_at ?? null };
  }

  async acknowledge(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const p = await this.policy(q, u, id);
      if (p.current_version === null) throw new ConflictException({ code: 'policy_not_published' });
      try { await q.query('insert into policy_acknowledgments(policy_id,version_no,user_id) values ($1,$2,$3)', [id, p.current_version, u.id]); }
      catch (e: any) { if (String(e.message).includes('policy_acknowledgments')) throw new ConflictException({ code: 'already_acknowledged' }); throw e; }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'policy.acknowledged', entityType: 'policy', entityId: id, after: { version: p.current_version } });
      return { id, version: p.current_version };
    });
  }

  /** Mandatory policies in force that this person has not yet acknowledged at the current version. */
  async pendingFor(u: AuthUser) {
    return (await this.db.query(
      `select p.id, p.policy_no, p.title, p.current_version as version from policies p
        where p.company_id=$1 and p.mandatory and p.current_version is not null
          and not exists (select 1 from policy_acknowledgments a where a.policy_id=p.id and a.version_no=p.current_version and a.user_id=$2) order by p.policy_no`, [u.companyId, u.id])).rows;
  }

  /** Who has and has not acknowledged the version in force. The audience is every active staff account. */
  async coverage(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'governance.read');
    const p = await this.policy(this.db, u, id);
    if (p.current_version === null) throw new ConflictException({ code: 'policy_not_published' });
    const staff = (await this.db.query(`select id, full_name from users where company_id=$1 and status='active' and user_type='staff' order by full_name`, [u.companyId])).rows;
    const done = new Set((await this.db.query('select user_id from policy_acknowledgments where policy_id=$1 and version_no=$2', [id, p.current_version])).rows.map((r: any) => r.user_id));
    const missing = staff.filter((s: any) => !done.has(s.id));
    return { policyNo: p.policy_no, version: p.current_version, required: staff.length, acknowledged: staff.length - missing.length, missing: missing.map((m: any) => ({ id: m.id, name: m.full_name })) };
  }

  async list(u: AuthUser) {
    const s = await this.authz.scopeFor(u.id, 'governance.read');
    const all = this.authz.has(s);
    return (await this.db.query(`select id, policy_no, title, category, mandatory, current_version from policies where company_id=$1 and ($2::boolean or current_version is not null) order by policy_no`, [u.companyId, all])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'governance.read');
    const p = await this.policy(this.db, u, id);
    p.versions = (await this.db.query('select version_no, summary, body, status, published_at, created_by, created_at from policy_versions where policy_id=$1 order by version_no', [id])).rows;
    return p;
  }
}
