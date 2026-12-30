import { pageSql } from '../../common/paging';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';

const COMPLAINT_CATEGORIES = ['order_problem', 'delivery_delay', 'missing_parcel', 'damaged_goods', 'merchant_complaint', 'driver_complaint'];
export interface Stats { createdAt: Date; completedOrders: number; totalSpent: number; lastOrderAt: Date | null; complaints90d: number }
export interface Rules { newDays: number; activeDays: number; inactiveDays: number; vipOrders: number; highValue: number; complaints: number }

/** Segments are computed from real activity with the editable rules in settings. A customer can be in several segments. */
export function segmentsFor(s: Stats, r: Rules, now = new Date()): string[] {
  const days = (d: Date) => (now.getTime() - d.getTime()) / 86400000;
  const out: string[] = [];
  if (days(s.createdAt) <= r.newDays) out.push('new');
  if (s.lastOrderAt) {
    const since = days(s.lastOrderAt);
    if (since <= r.activeDays) out.push('active');
    else if (since > r.inactiveDays) out.push('inactive');
    else if (s.completedOrders >= 2) out.push('at_risk'); // used to order, now drifting
  } else if (days(s.createdAt) > r.newDays) out.push('inactive');
  if (s.completedOrders >= r.vipOrders) out.push('vip');
  if (s.totalSpent >= r.highValue) out.push('high_value');
  if (s.complaints90d >= r.complaints) out.push('frequent_complaints');
  return out;
}

@Injectable()
export class CrmService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly settings: SettingsService) {}

  private async rules(companyId: string): Promise<Rules> {
    const g = (k: string) => this.settings.getValue<number>(this.db, companyId, k);
    return { newDays: await g('crm.new_days'), activeDays: await g('crm.active_days'), inactiveDays: await g('crm.inactive_days'),
      vipOrders: await g('crm.vip_orders'), highValue: await g('crm.high_value_dzd'), complaints: await g('crm.complaints_threshold') };
  }

  private statsSql = `
    select u.id, u.full_name, u.phone, u.preferred_language, u.created_at, u.status,
           coalesce(o.n,0)::int as completed_orders, coalesce(o.spent,0)::float as total_spent, o.last_at,
           coalesce(c.n,0)::int as complaints_90d, coalesce(p.marketing_consent,false) as marketing_consent
      from users u
      left join (select customer_id, count(*) as n, sum(total) as spent, max(created_at) as last_at from orders where status='completed' group by customer_id) o on o.customer_id=u.id
      left join (select requester_id, count(*) as n from tickets where created_at > now() - interval '90 days' and category = any($2::text[]) group by requester_id) c on c.requester_id=u.id
      left join customer_profiles p on p.user_id=u.id
     where u.company_id=$1 and u.user_type='customer'`;

  private toStats(r: any): Stats { return { createdAt: new Date(r.created_at), completedOrders: r.completed_orders, totalSpent: r.total_spent, lastOrderAt: r.last_at ? new Date(r.last_at) : null, complaints90d: r.complaints_90d }; }

  async list(u: AuthUser, f: { segment?: string; q?: string; limit?: number }) {
    await this.authz.assert(u.id, 'crm.read');
    const rules = await this.rules(u.companyId);
    const like = f.q ? `%${f.q.replace(/[\\%_]/g, m => '\\' + m)}%` : null;
    const rows = (await this.db.query(`${this.statsSql} and ($3::text is null or u.full_name ilike $3 escape '\\' or u.phone ilike $3 escape '\\') order by u.created_at desc ${pageSql(1000)}`, [u.companyId, COMPLAINT_CATEGORIES, like])).rows;
    const out = rows.map((r: any) => ({ id: r.id, full_name: r.full_name, phone: r.phone, completed_orders: r.completed_orders, total_spent: r.total_spent, last_order_at: r.last_at, segments: segmentsFor(this.toStats(r), rules) }));
    return out.filter((r: any) => !f.segment || r.segments.includes(f.segment)).slice(0, Math.min(f.limit ?? 100, 200));
  }

  async get(u: AuthUser, customerId: string) {
    await this.authz.assert(u.id, 'crm.read');
    const r = (await this.db.query(`${this.statsSql} and u.id=$3`, [u.companyId, COMPLAINT_CATEGORIES, customerId])).rows[0];
    if (!r) throw new NotFoundException({ code: 'customer_not_found' });
    await this.db.tx(q => this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'customer.viewed', entityType: 'customer', entityId: customerId })); // personal data access is logged
    const rules = await this.rules(u.companyId);
    const tickets = (await this.db.query('select id, ticket_no, category, status, subject, created_at from tickets where requester_id=$1 order by created_at desc limit 20', [customerId])).rows;
    const orders = (await this.db.query('select id, order_no, status, total::text, created_at from orders where customer_id=$1 order by created_at desc limit 20', [customerId])).rows;
    const notes = (await this.db.query('select id, author_id, body, created_at from crm_notes where customer_id=$1 order by created_at desc limit 50', [customerId])).rows;
    const followups = (await this.db.query(`select id, assigned_to, due_at, note, status from crm_followups where customer_id=$1 order by due_at`, [customerId])).rows;
    return { id: r.id, full_name: r.full_name, phone: r.phone, preferred_language: r.preferred_language, status: r.status, registered_at: r.created_at, marketing_consent: r.marketing_consent,
      stats: { completed_orders: r.completed_orders, total_spent: r.total_spent, last_order_at: r.last_at, complaints_90d: r.complaints_90d }, segments: segmentsFor(this.toStats(r), rules), tickets, orders, notes, followups };
  }

  private async customer(u: AuthUser, id: string) {
    if (!(await this.db.query(`select 1 from users where id=$1 and company_id=$2 and user_type='customer'`, [id, u.companyId])).rowCount) throw new NotFoundException({ code: 'customer_not_found' });
  }

  async addNote(u: AuthUser, customerId: string, body: string) {
    await this.authz.assert(u.id, 'crm.write'); await this.customer(u, customerId);
    return (await this.db.query('insert into crm_notes(company_id,customer_id,author_id,body) values ($1,$2,$3,$4) returning id, body, created_at', [u.companyId, customerId, u.id, body])).rows[0];
  }

  async addFollowup(u: AuthUser, customerId: string, d: { dueAt: string; note: string; assignedTo?: string }) {
    await this.authz.assert(u.id, 'crm.write'); await this.customer(u, customerId);
    const due = new Date(d.dueAt); if (isNaN(+due)) throw new BadRequestException({ code: 'invalid_date' });
    const assignee = d.assignedTo ?? u.id;
    const ok = (await this.db.query(`select 1 from users where id=$1 and company_id=$2 and user_type='staff' and status='active'`, [assignee, u.companyId])).rowCount
      && (await this.authz.scopeFor(assignee, 'crm.read')).company; // the assignee must be able to open the customer's profile
    if (!ok) throw new BadRequestException({ code: 'assignee_not_agent' });
    return (await this.db.query('insert into crm_followups(company_id,customer_id,assigned_to,due_at,note,created_by) values ($1,$2,$3,$4,$5,$6) returning *', [u.companyId, customerId, assignee, due, d.note, u.id])).rows[0];
  }

  async myFollowups(u: AuthUser, overdueOnly: boolean) {
    await this.authz.assert(u.id, 'crm.read');
    return (await this.db.query(
      `select f.id, f.customer_id, c.full_name, f.due_at, f.note, (f.due_at < now()) as overdue from crm_followups f join users c on c.id=f.customer_id
        where f.assigned_to=$1 and f.status='open' and (not $2::boolean or f.due_at < now()) order by f.due_at`, [u.id, overdueOnly])).rows;
  }

  async completeFollowup(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'crm.write');
    const r = await this.db.query(`update crm_followups set status='done', done_at=now() where id=$1 and company_id=$2 and assigned_to=$3 and status='open' returning id`, [id, u.companyId, u.id]);
    if (!r.rowCount) throw new NotFoundException({ code: 'followup_not_found' });
    return { id, status: 'done' };
  }

  /** Customer-controlled: marketing messages need explicit opt-in, and every change is audited. */
  async setConsent(u: AuthUser, consent: boolean) {
    return this.db.tx(async q => {
      const before = (await q.query('select marketing_consent from customer_profiles where user_id=$1', [u.id])).rows[0]?.marketing_consent ?? false;
      await q.query(`insert into customer_profiles(user_id,marketing_consent,consent_updated_at) values ($1,$2,now()) on conflict (user_id) do update set marketing_consent=excluded.marketing_consent, consent_updated_at=now()`, [u.id, consent]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'consent.marketing', entityType: 'customer', entityId: u.id, before: { consent: before }, after: { consent } });
      return { marketingConsent: consent };
    });
  }
}
