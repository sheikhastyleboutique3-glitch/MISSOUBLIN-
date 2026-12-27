import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

export type ApprovalRequest = {
  id: string; company_id: string; type: string; payload: any; amount: string | null;
  reason: string | null; requested_by: string; status: string; branch_id?: string | null;
};
/** Runs inside the deciding transaction once the last level approves. If it throws, nothing is applied. */
/** Runs before a decision is recorded; throw (e.g. ForbiddenException) to refuse an approver for a business reason. */
export type ApprovalGuard = (q: Queryable, req: ApprovalRequest, actorId: string) => Promise<void>;
export type ApprovalHandler = (q: Queryable, req: ApprovalRequest) => Promise<void>;

/** Everyone who asked for or decided an approval about a record (found by its id in the request payload). */
export async function approvalParticipants(q: Queryable, companyId: string, types: string[], payloadKey: string, id: string): Promise<string[]> {
  const r = await q.query<{ uid: string }>(
    `select r.requested_by as uid from approval_requests r where r.company_id=$1 and r.type = any($2::text[]) and r.payload->>$3 = $4
     union select s.decided_by from approval_steps s join approval_requests r on r.id=s.request_id
      where r.company_id=$1 and r.type = any($2::text[]) and r.payload->>$3 = $4 and s.decided_by is not null`, [companyId, types, payloadKey, id]);
  return r.rows.map(x => x.uid);
}

@Injectable()
export class ApprovalsService {
  private handlers = new Map<string, ApprovalHandler>();
  private rejectHandlers = new Map<string, ApprovalHandler>();
  private guards = new Map<string, ApprovalGuard>();
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  /** `onReject` runs in the deciding transaction when the request is rejected at any level. */
  register(type: string, h: ApprovalHandler, onReject?: ApprovalHandler, guard?: ApprovalGuard) { this.handlers.set(type, h); if (onReject) this.rejectHandlers.set(type, onReject); if (guard) this.guards.set(type, guard); }

  /** Creates the request and its steps from policy. Fails closed when no policy exists. */
  async request(q: Queryable, actor: AuthUser, type: string, payload: unknown, opts: { amount?: number; reason?: string; branchId?: string | null } = {}) {
    const pol = (await q.query<{ level: number; required_permission: string; up_to_amount: string | null; always_escalate: boolean }>(
      'select level, required_permission, up_to_amount, always_escalate from approval_policies where company_id = $1 and type = $2 order by level',
      [actor.companyId, type])).rows;
    if (!pol.length) throw new BadRequestException({ code: 'no_approval_policy', type });
    const amount = opts.amount ?? 0;
    const needed: typeof pol = [];
    for (const p of pol) { needed.push(p); if (!p.always_escalate && (p.up_to_amount === null || Number(p.up_to_amount) >= amount)) break; }
    const req = (await q.query(
      `insert into approval_requests(company_id,type,payload,amount,reason,requested_by,branch_id) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [actor.companyId, type, JSON.stringify(payload), opts.amount ?? null, opts.reason ?? null, actor.id, opts.branchId ?? null])).rows[0];
    for (const p of needed) {
      await q.query('insert into approval_steps(request_id, level, required_permission) values ($1,$2,$3)', [req.id, p.level, p.required_permission]);
    }
    await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'approval.requested', entityType: 'approval', entityId: req.id, after: { type, payload, amount: opts.amount }, reason: opts.reason, approvalId: req.id });
    return req as ApprovalRequest;
  }

  async listPending(actor: AuthUser) {
    await this.authz.assertAny(actor.id, 'approvals.read');
    return (await this.db.query(
      `select r.*, u.full_name as requested_by_name,
              (select min(level) from approval_steps s where s.request_id = r.id and s.decision is null) as next_level,
              (select required_permission from approval_steps s where s.request_id = r.id and s.decision is null order by level limit 1) as next_permission
         from approval_requests r join users u on u.id = r.requested_by where r.company_id = $1 and r.status = 'pending' order by r.created_at`, [actor.companyId])).rows;
  }

  async decide(actor: AuthUser, requestId: string, decision: 'approved' | 'rejected', comment?: string) {
    try {
      return await this.db.tx(async q => {
        const req = (await q.query('select * from approval_requests where id = $1 and company_id = $2 for update', [requestId, actor.companyId])).rows[0] as ApprovalRequest | undefined;
        if (!req) throw new NotFoundException({ code: 'approval_not_found' });
        if (req.status !== 'pending') throw new BadRequestException({ code: 'approval_not_pending' });
        if (req.requested_by === actor.id) throw new ForbiddenException({ code: 'separation_of_duties' });
        const steps = (await q.query('select * from approval_steps where request_id = $1 order by level', [requestId])).rows;
        const step = steps.find(s => s.decision === null);
        if (!step) throw new BadRequestException({ code: 'approval_not_pending' });
        // The approver's scope must cover the request: its branch if it has one, otherwise the whole company.
        await this.authz.assert(actor.id, step.required_permission, req.branch_id ? { branchId: req.branch_id } : {}, q);
        if (steps.some(s => s.decided_by === actor.id)) throw new ForbiddenException({ code: 'separation_of_duties' });
        const guard = this.guards.get(req.type); if (guard) await guard(q, req, actor.id);
        await q.query('update approval_steps set decided_by=$2, decision=$3, comment=$4, decided_at=now() where id=$1', [step.id, actor.id, decision, comment ?? null]);

        let status = 'pending';
        if (decision === 'rejected') { status = 'rejected'; const rh = this.rejectHandlers.get(req.type); if (rh) await rh(q, req); }
        else if (steps.every(s => s.id === step.id || s.decision === 'approved')) {
          const h = this.handlers.get(req.type);
          if (!h) throw new BadRequestException({ code: 'no_handler', type: req.type });
          try { await h(q, req); } catch (err: any) { err.__handlerFailed = true; throw err; }
          status = 'approved';
        }
        if (status !== 'pending') await q.query('update approval_requests set status=$2, decided_at=now() where id=$1', [requestId, status]);
        await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: `approval.${decision}`, entityType: 'approval', entityId: requestId, after: { level: step.level, status }, reason: comment, approvalId: requestId });
        return { id: requestId, status, level: step.level };
      });
    } catch (e: any) {
      // A handler failure must never look like success: record it on the request, outside the rolled-back tx.
      if (e?.__handlerFailed) {
        await this.db.query(`update approval_requests set status='failed', failure=$2, decided_at=now() where id=$1 and status='pending'`, [requestId, String(e.message)]);
        await this.db.tx(q => this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'approval.failed', entityType: 'approval', entityId: requestId, after: { error: String(e.message) }, approvalId: requestId }));
      }
      if (e?.__handlerFailed) throw new ConflictException({ code: 'approval_apply_failed', message: 'Approved but could not be applied; recorded as failed.' });
      throw e;
    }
  }
}
