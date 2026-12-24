import { Inject, Injectable } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';

export interface AuditEntry {
  companyId: string | null;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  approvalId?: string;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Written inside the caller's transaction so an action and its audit record commit or fail together. */
  async log(q: Queryable, e: AuditEntry) {
    await q.query(
      `insert into audit_events(company_id, actor_id, action, entity_type, entity_id, before, after, reason, approval_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [e.companyId, e.actorId, e.action, e.entityType, e.entityId,
        e.before === undefined ? null : JSON.stringify(e.before),
        e.after === undefined ? null : JSON.stringify(e.after), e.reason ?? null, e.approvalId ?? null],
    );
  }

  async list(companyId: string, filter: { entityType?: string; entityId?: string; limit?: number } = {}) {
    const limit = Math.min(filter.limit ?? 100, 500);
    const r = await this.db.query(
      `select id, actor_id, action, entity_type, entity_id, before, after, reason, approval_id, created_at
       from audit_events where company_id = $1
         and ($2::text is null or entity_type = $2) and ($3::text is null or entity_id = $3)
       order by id desc limit $4`,
      [companyId, filter.entityType ?? null, filter.entityId ?? null, limit],
    );
    return r.rows;
  }
}
