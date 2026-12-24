import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { normalizePhone } from '../../common/phone';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

/**
 * Call log and callback requests. This system does not record calls: only the facts an agent enters.
 * Recording would need legal review (notice and consent) and a telephony integration first.
 */
@Injectable()
export class CallsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService) {}

  private async customerByPhone(companyId: string, phone: string) {
    return (await this.db.query(`select id from users where company_id=$1 and phone=$2 and user_type='customer'`, [companyId, phone])).rows[0]?.id ?? null;
  }

  async logCall(u: AuthUser, d: { direction: string; phone: string; outcome: string; durationSec?: number; ticketId?: string; notes?: string }) {
    await this.authz.assert(u.id, 'support.work');
    const phone = normalizePhone(d.phone); if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    if (d.ticketId && !(await this.db.query('select 1 from tickets where id=$1 and company_id=$2', [d.ticketId, u.companyId])).rowCount) throw new NotFoundException({ code: 'ticket_not_found' });
    const customerId = await this.customerByPhone(u.companyId, phone);
    return (await this.db.query(
      `insert into call_logs(company_id,direction,phone,customer_id,agent_id,outcome,duration_sec,ticket_id,notes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [u.companyId, d.direction, phone, customerId, u.id, d.outcome, d.durationSec ?? null, d.ticketId ?? null, d.notes ?? null])).rows[0];
  }

  async listCalls(u: AuthUser, limit = 100) {
    await this.authz.assert(u.id, 'support.read');
    return (await this.db.query('select * from call_logs where company_id=$1 order by started_at desc limit $2', [u.companyId, Math.min(limit, 500)])).rows;
  }

  async requestCallback(u: AuthUser, d: { phone: string; dueAt: string; notes?: string; assignedTo?: string }) {
    await this.authz.assert(u.id, 'support.work');
    const phone = normalizePhone(d.phone); if (!phone) throw new BadRequestException({ code: 'invalid_phone' });
    const due = new Date(d.dueAt); if (isNaN(+due)) throw new BadRequestException({ code: 'invalid_date' });
    if (d.assignedTo && !(await this.authz.scopeFor(d.assignedTo, 'support.work')).company) throw new BadRequestException({ code: 'assignee_not_agent' });
    return (await this.db.query(
      `insert into callbacks(company_id,phone,customer_id,due_at,assigned_to,notes,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [u.companyId, phone, await this.customerByPhone(u.companyId, phone), due, d.assignedTo ?? null, d.notes ?? null, u.id])).rows[0];
  }

  async openCallbacks(u: AuthUser, mine: boolean) {
    await this.authz.assert(u.id, 'support.read');
    return (await this.db.query(
      `select id, phone, customer_id, due_at, assigned_to, notes, (due_at < now()) as overdue from callbacks
        where company_id=$1 and status='open' and (not $2::boolean or assigned_to=$3) order by due_at`, [u.companyId, mine, u.id])).rows;
  }

  async completeCallback(u: AuthUser, id: string, notes?: string) {
    await this.authz.assert(u.id, 'support.work');
    const sup = (await this.authz.scopeFor(u.id, 'support.supervise')).company;
    const r = await this.db.query(
      `update callbacks set status='done', done_at=now(), notes=coalesce($4, notes) where id=$1 and company_id=$2 and status='open' and (assigned_to is null or assigned_to=$3 or $5::boolean) returning id`,
      [id, u.companyId, u.id, notes ?? null, sup]);
    if (!r.rowCount) throw new NotFoundException({ code: 'callback_not_found' });
    return { id, status: 'done' };
  }
}
