import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { localDate } from '../../common/zoned';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { COMPLIANCE_EXAMPLES } from './compliance-examples';

const STEP: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 };
/** Adds whole months to a YYYY-MM-DD date, keeping the day or the month's last day (31 Jan + 1 month = 28/29 Feb). Pure calendar arithmetic, not a legal rule. */
export function addMonths(iso: string, n: number): string {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1, d = +iso.slice(8, 10);
  const last = new Date(Date.UTC(y, m + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m + n, Math.min(d, last))).toISOString().slice(0, 10);
}
/** Changing what the obligation SAYS invalidates its verification; changing who owns it or when it is due does not. */
const SUBSTANCE = ['title', 'authority', 'category', 'description', 'frequency', 'sourceRef'] as const;

interface Patch { title?: string; authority?: string; category?: string; description?: string; frequency?: string; ownerId?: string; departmentId?: string; nextDueOn?: string; sourceRef?: string }

/**
 * Register of the company's legal and regulatory duties.
 * The system tracks owners, due dates and filings. It does NOT know what the law requires: every obligation starts as an unverified draft and
 * becomes active only after a legal reviewer, who is not the person who wrote it, confirms it against an official text and records the citation.
 */
@Injectable()
export class ComplianceService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  private today(q: Queryable, companyId: string) { return this.settings.getValue<string>(q, companyId, 'company.timezone').then(tz => localDate(new Date(), tz)); }

  async examples(u: AuthUser) {
    await this.authz.assertAny(u.id, 'compliance.read');
    const lang = u.language === 'fr' ? 'fr' : u.language === 'en' ? 'en' : 'ar';
    const done = new Set((await this.db.query('select example_key from compliance_obligations where company_id=$1 and example_key is not null', [u.companyId])).rows.map((r: any) => r.example_key));
    return COMPLIANCE_EXAMPLES.map(e => ({ key: e.key, category: e.category, authority: e.authority, suggestedFrequency: e.frequency, suggestedRef: e.suggestedRef ?? null, title: e.title[lang], description: e.description[lang], imported: done.has(e.key),
      notice: 'Example only. Not legal advice. Must be verified by a legal reviewer before it counts.' }));
  }

  async importExamples(u: AuthUser, keys: string[], ownerId?: string) {
    await this.authz.assert(u.id, 'compliance.manage');
    const lang = u.language === 'fr' ? 'fr' : u.language === 'en' ? 'en' : 'ar';
    return this.db.tx(async q => {
      const owner = ownerId ?? u.id;
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [owner, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const out: { key: string; id: string; refNo: string }[] = [];
      for (const key of [...new Set(keys)]) {
        const e = COMPLIANCE_EXAMPLES.find(x => x.key === key);
        if (!e) throw new NotFoundException({ code: 'example_not_found' });
        if ((await q.query('select 1 from compliance_obligations where company_id=$1 and example_key=$2', [u.companyId, key])).rowCount) throw new ConflictException({ code: 'example_already_imported' });
        const no = `OB-${String((await q.query(`select nextval('compliance_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
        const r = (await q.query(`insert into compliance_obligations(company_id,ref_no,title,authority,category,description,frequency,owner_id,suggested_ref,origin,example_key,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'example',$10,$11) returning id`,
          [u.companyId, no, e.title[lang], e.authority, e.category, e.description[lang], e.frequency, owner, e.suggestedRef ?? null, key, u.id])).rows[0];
        await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'compliance.example_imported', entityType: 'compliance_obligation', entityId: r.id, after: { key, refNo: no, verified: false } });
        out.push({ key, id: r.id, refNo: no });
      }
      return { imported: out, status: 'draft', verified: false };
    });
  }

  async create(u: AuthUser, d: { title: string; authority?: string; category: string; description?: string; frequency: string; ownerId?: string; departmentId?: string; nextDueOn?: string; sourceRef?: string }) {
    await this.authz.assert(u.id, 'compliance.manage');
    return this.db.tx(async q => {
      const owner = d.ownerId ?? u.id;
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [owner, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const no = `OB-${String((await q.query(`select nextval('compliance_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
      const r = (await q.query(`insert into compliance_obligations(company_id,ref_no,title,authority,category,description,frequency,owner_id,department_id,next_due_on,source_ref,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [u.companyId, no, d.title, d.authority ?? null, d.category, d.description ?? null, d.frequency, owner, d.departmentId ?? null, d.nextDueOn ?? null, d.sourceRef ?? null, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'compliance.created', entityType: 'compliance_obligation', entityId: r.id, after: { refNo: no, category: d.category } });
      return { id: r.id, refNo: no, status: 'draft' };
    });
  }

  private async lock(q: Queryable, u: AuthUser, id: string) {
    const o = (await q.query('select * from compliance_obligations where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!o) throw new NotFoundException({ code: 'obligation_not_found' });
    return o;
  }

  async update(u: AuthUser, id: string, p: Patch) {
    await this.authz.assert(u.id, 'compliance.manage');
    return this.db.tx(async q => {
      const o = await this.lock(q, u, id);
      if (o.status === 'retired') throw new ConflictException({ code: 'obligation_retired' });
      if (p.ownerId && !(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [p.ownerId, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const col: Record<string, string> = { title: 'title', authority: 'authority', category: 'category', description: 'description', frequency: 'frequency', ownerId: 'owner_id', departmentId: 'department_id', nextDueOn: 'next_due_on', sourceRef: 'source_ref' };
      const sets: string[] = [], vals: unknown[] = [id];
      for (const [k, v] of Object.entries(p)) if (v !== undefined && col[k]) { vals.push(v); sets.push(`${col[k]}=$${vals.length}`); }
      if (!sets.length) throw new BadRequestException({ code: 'nothing_to_update' });
      const changedSubstance = o.status === 'active' && SUBSTANCE.some(k => (p as any)[k] !== undefined && String((p as any)[k]) !== String(o[col[k]] ?? ''));
      if (changedSubstance) sets.push(`status='draft'`, `verified=false`, `verified_by=null`, `verified_at=null`);
      vals.push(u.id); sets.push(`last_edited_by=$${vals.length}`);
      await q.query(`update compliance_obligations set ${sets.join(', ')} where id=$1`, vals);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: changedSubstance ? 'compliance.reverification_required' : 'compliance.updated', entityType: 'compliance_obligation', entityId: id, before: { status: o.status }, after: p });
      return { id, status: changedSubstance ? 'draft' : o.status, reverificationRequired: changedSubstance };
    });
  }

  /** The legal reviewer confirms the obligation against an official text. The citation is mandatory, and the reviewer cannot be the person who wrote or last edited it. */
  async verify(u: AuthUser, id: string, d: { sourceRef?: string; note: string }) {
    await this.authz.assert(u.id, 'compliance.verify');
    return this.db.tx(async q => {
      const o = await this.lock(q, u, id);
      if (o.status !== 'draft') throw new ConflictException({ code: 'obligation_not_draft' });
      if (o.created_by === u.id || o.last_edited_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      const ref = (d.sourceRef ?? o.source_ref ?? '').trim();
      if (!ref) throw new BadRequestException({ code: 'source_ref_required' });
      if (!d.note || d.note.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
      if (!o.owner_id) throw new BadRequestException({ code: 'owner_invalid' });
      if (['monthly', 'quarterly', 'yearly', 'custom'].includes(o.frequency) && !o.next_due_on) throw new BadRequestException({ code: 'next_due_required' });
      await q.query(`update compliance_obligations set status='active', verified=true, verified_by=$2, verified_at=now(), verification_note=$3, source_ref=$4 where id=$1`, [id, u.id, d.note, ref]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'compliance.verified', entityType: 'compliance_obligation', entityId: id, after: { sourceRef: ref }, reason: d.note });
      return { id, status: 'active' };
    });
  }

  async retire(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'compliance.manage');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const o = await this.lock(q, u, id);
      if (o.status === 'retired') throw new ConflictException({ code: 'obligation_retired' });
      await q.query(`update compliance_obligations set status='retired', retired_reason=$2, next_due_on=null where id=$1`, [id, reason]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'compliance.retired', entityType: 'compliance_obligation', entityId: id, reason });
      return { id, status: 'retired' };
    });
  }

  /** Records proof that the duty was met for the current due date, then moves the due date forward by the calendar step of its frequency. */
  async completeCycle(u: AuthUser, id: string, d: { filedOn: string; reference: string; note?: string; nextDueOn?: string }) {
    await this.authz.assert(u.id, 'compliance.manage');
    return this.db.tx(async q => {
      const o = await this.lock(q, u, id);
      if (o.status !== 'active') throw new ConflictException({ code: 'obligation_not_active' });
      if (d.filedOn > (await this.today(q, u.companyId))) throw new BadRequestException({ code: 'filed_in_future' });
      let next: string | null;
      if (d.nextDueOn) next = d.nextDueOn;
      else if (STEP[o.frequency] && o.next_due_on) next = addMonths(String(o.next_due_on), STEP[o.frequency]);
      else if (o.frequency === 'custom') throw new BadRequestException({ code: 'next_due_required' });
      else next = null;
      await q.query('insert into compliance_evidence(obligation_id,due_on,filed_on,reference,note,recorded_by) values ($1,$2,$3,$4,$5,$6)', [id, o.next_due_on, d.filedOn, d.reference, d.note ?? null, u.id]);
      if (o.frequency === 'once') await q.query(`update compliance_obligations set status='retired', retired_reason='Completed', next_due_on=null where id=$1`, [id]);
      else await q.query('update compliance_obligations set next_due_on=$2, last_alert_on=null where id=$1', [id, next]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'compliance.cycle_completed', entityType: 'compliance_obligation', entityId: id, after: { dueOn: o.next_due_on, filedOn: d.filedOn, reference: d.reference, nextDueOn: next } });
      return { id, status: o.frequency === 'once' ? 'retired' : 'active', nextDueOn: next };
    });
  }

  private readonly cols = `o.id, o.ref_no, o.title, o.authority, o.category, o.frequency, o.owner_id, (select full_name from users where id = o.owner_id) as owner_name, o.created_by, o.last_edited_by, o.next_due_on, o.status, o.verified, o.origin, o.source_ref, o.suggested_ref,
    case when o.status='active' and o.next_due_on is not null then (o.next_due_on - $2::date) end as days_left,
    (o.status='active' and o.next_due_on is not null and o.next_due_on < $2::date) as overdue`;

  async list(u: AuthUser, f: { status?: string; category?: string; overdue?: boolean } = {}) {
    await this.authz.assertAny(u.id, 'compliance.read');
    const today = await this.today(this.db, u.companyId);
    const rows = (await this.db.query(`select ${this.cols} from compliance_obligations o where o.company_id=$1 and ($3::text is null or o.status=$3) and ($4::text is null or o.category=$4) order by o.next_due_on nulls last, o.ref_no ${pageSql(500)}`, [u.companyId, today, f.status ?? null, f.category ?? null])).rows;
    return f.overdue ? rows.filter((r: any) => r.overdue) : rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'compliance.read');
    const today = await this.today(this.db, u.companyId);
    const o = (await this.db.query(`select ${this.cols}, o.description, o.verification_note, o.verified_by, o.verified_at, o.retired_reason from compliance_obligations o where o.id=$1 and o.company_id=$3`, [id, today, u.companyId])).rows[0];
    if (!o) throw new NotFoundException({ code: 'obligation_not_found' });
    o.evidence = (await this.db.query('select due_on, filed_on, reference, note, recorded_by, created_at from compliance_evidence where obligation_id=$1 order by created_at', [id])).rows;
    return o;
  }

  /** Counts for a dashboard. "Unverified" are obligations that exist on paper but that nobody has confirmed against the law. */
  async summary(u: AuthUser) {
    await this.authz.assertAny(u.id, 'compliance.read');
    const today = await this.today(this.db, u.companyId);
    const window = await this.settings.getValue<number>(this.db, u.companyId, 'compliance.alert_days');
    return (await this.db.query(
      `select count(*) filter (where status='active')::int as active, count(*) filter (where status='draft')::int as unverified_drafts,
              count(*) filter (where status='active' and next_due_on < $2::date)::int as overdue,
              count(*) filter (where status='active' and next_due_on >= $2::date and next_due_on - $2::date <= $3)::int as due_soon
         from compliance_obligations where company_id=$1`, [u.companyId, today, window])).rows[0];
  }

  /** Reminds each owner of duties that are due soon or overdue, at most once per day per obligation. */
  async runDueCheck(u: AuthUser) {
    await this.authz.assert(u.id, 'compliance.manage');
    return this.dueCheckFor(u.companyId);
  }

  /** The same check without a person, for the scheduler. */
  dueCheckFor(companyId: string) {
    const u = { companyId };
    return this.db.tx(async q => {
      const today = await this.today(q, u.companyId); const window = await this.settings.getValue<number>(q, u.companyId, 'compliance.alert_days');
      const rows = (await q.query(`select id, title, owner_id, next_due_on::text as due, (next_due_on - $2::date) as left from compliance_obligations
        where company_id=$1 and status='active' and owner_id is not null and next_due_on is not null and next_due_on - $2::date <= $3 and (last_alert_on is null or last_alert_on < $2::date) for update`, [u.companyId, today, window])).rows;
      for (const r of rows) {
        await this.notifications.notify(q, r.owner_id, r.left < 0 ? 'obligation_overdue' : 'obligation_due', { title: r.title, date: r.due, days: Math.abs(r.left) });
        await q.query('update compliance_obligations set last_alert_on=$2 where id=$1', [r.id, today]);
      }
      return { notified: rows.length };
    });
  }
}
