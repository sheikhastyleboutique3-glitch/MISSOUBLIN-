import { Inject, Injectable } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { localDate } from '../../common/zoned';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { IN_AUDIENCE } from '../corporate/policies.service';

/**
 * Reminders the scheduler sends without a person pressing a button. Each one is sent once per stage
 * ("soon", then "expired" / "overdue"), never every day, and only to people who can act on it.
 */
@Injectable()
export class RemindersService {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  /** Active staff of the company holding a permission (any scope). */
  private async holders(q: Queryable, companyId: string, permission: string): Promise<string[]> {
    return (await q.query(`select distinct u.id from users u join user_roles ur on ur.user_id=u.id join role_permissions rp on rp.role_id=ur.role_id
                            where u.company_id=$1 and u.status='active' and u.user_type='staff' and rp.permission_code=$2`, [companyId, permission])).rows.map((r: any) => r.id);
  }

  /** Vehicle papers (registration, insurance, permit, inspection): told once when within the window, once when expired. Only the newest paper of each kind counts. */
  vehicleDocumentsFor(companyId: string) {
    return this.db.tx(async q => {
      const days = await this.settings.getValue<number>(q, companyId, 'fleet.document_alert_days');
      const today = localDate(new Date(), await this.settings.getValue<string>(q, companyId, 'company.timezone'));
      const rows = (await q.query(
        `select d.id, d.kind, d.expires_on::text as expires_on, v.plate, (d.expires_on < $2::date) as expired, d.alert_stage
           from vehicle_documents d join vehicles v on v.id=d.vehicle_id
          where v.company_id=$1 and v.status <> 'retired' and d.expires_on - $2::date <= $3
            and d.expires_on = (select max(d2.expires_on) from vehicle_documents d2 where d2.vehicle_id=d.vehicle_id and d2.kind=d.kind)
            and (d.alert_stage is null or (d.alert_stage='soon' and d.expires_on < $2::date))
          for update of d`, [companyId, today, days])).rows;
      if (!rows.length) return { notified: 0 };
      const to = await this.holders(q, companyId, 'fleet.manage');
      for (const r of rows) {
        for (const uid of to) await this.notifications.notify(q, uid, r.expired ? 'vehicle_document_expired' : 'vehicle_document_expiring', { plate: r.plate, kind: r.kind, date: r.expires_on });
        await q.query('update vehicle_documents set alert_stage=$2 where id=$1', [r.id, r.expired ? 'expired' : 'soon']);
      }
      return { notified: rows.length, people: to.length };
    });
  }

  /** Mandatory policies in force not yet acknowledged at the current version: each such person is reminded at most once per period. */
  policyAcknowledgmentsFor(companyId: string) {
    return this.db.tx(async q => {
      const every = await this.settings.getValue<number>(q, companyId, 'governance.ack_reminder_days');
      const rows = (await q.query(
        `select p.policy_no, p.title, p.current_version as version, u.id as user_id
           from policies p join users u on u.company_id=p.company_id and u.status='active' and u.user_type='staff'
          where p.company_id=$1 and p.mandatory and p.current_version is not null and ${IN_AUDIENCE('p', 'u.id')}
            and not exists (select 1 from policy_acknowledgments a where a.policy_id=p.id and a.version_no=p.current_version and a.user_id=u.id)
            and not exists (select 1 from notifications n where n.user_id=u.id and n.kind='policy_ack_reminder' and n.params->>'policyNo'=p.policy_no
                            and n.params->>'version'=p.current_version::text and n.created_at > now() - ($2 * interval '1 day'))`, [companyId, every])).rows;
      for (const r of rows) await this.notifications.notify(q, r.user_id, 'policy_ack_reminder', { policyNo: r.policy_no, title: r.title, version: String(r.version) });
      return { reminded: rows.length };
    });
  }

  /** Open IT tickets close to their resolution deadline, then past it. Waiting on the requester pauses the clock, so those are skipped. */
  itTicketDeadlinesFor(companyId: string) {
    return this.db.tx(async q => {
      const hours = await this.settings.getValue<number>(q, companyId, 'it.due_reminder_hours');
      const rows = (await q.query(
        `select id, ticket_no, title, assignee_id, resolve_due, (resolve_due < now()) as overdue from it_tickets
          where company_id=$1 and status in ('new','assigned','in_progress') and resolve_due is not null
            and resolve_due <= now() + ($2 * interval '1 hour')
            and (due_alert is null or (due_alert='soon' and resolve_due < now()))
          for update`, [companyId, hours])).rows;
      if (!rows.length) return { notified: 0 };
      let agents: string[] | null = null;
      for (const r of rows) {
        const to = r.assignee_id ? [r.assignee_id] : (agents ??= await this.holders(q, companyId, 'it.agent'));
        for (const uid of to) await this.notifications.notify(q, uid, r.overdue ? 'it_ticket_overdue' : 'it_ticket_due_soon', { ticketNo: r.ticket_no, title: r.title });
        await q.query('update it_tickets set due_alert=$2 where id=$1', [r.id, r.overdue ? 'overdue' : 'soon']);
      }
      return { notified: rows.length };
    });
  }
}
