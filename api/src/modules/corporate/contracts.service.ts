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

export const LEGAL_CONTRACT = 'legal_contract', CONTRACT_AMENDMENT = 'legal_contract_amendment';
export interface ContractIn { title: string; kind: string; counterparty: string; supplierId?: string; merchantId?: string; ownerId?: string; departmentId?: string; startDate: string; endDate?: string; renewalNoticeDays?: number; value?: number; confidential?: boolean; summary: string; documentRef?: string }

/**
 * Commercial and legal contracts (employment contracts live in HR).
 * Only the register is kept here: key terms, versions, dates, owner. The contract file itself is a reference, because no file storage exists yet.
 * A contract becomes active only after someone other than its creator approves it; its dates and value change only through an approved amendment, and every version is kept.
 */
@Injectable()
export class LegalContractsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService,
    private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  onModuleInit() {
    this.approvals.register(LEGAL_CONTRACT,
      async (q, req) => { const r = await q.query(`update legal_contracts set status='active' where id=$1 and status='pending_approval' returning id`, [(req.payload as any).contractId]); if (!r.rowCount) throw new Error('contract is no longer pending'); },
      async (q, req) => { await q.query(`update legal_contracts set status='rejected' where id=$1 and status='pending_approval'`, [(req.payload as any).contractId]); },
      async (q, req, actorId) => { // whoever drafted the contract cannot approve it
        const c = (await q.query('select created_by from legal_contracts where id=$1', [(req.payload as any).contractId])).rows[0];
        if (c?.created_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
    this.approvals.register(CONTRACT_AMENDMENT,
      async (q, req) => {
        const a = (await q.query(`select * from legal_contract_amendments where id=$1 and status='pending' for update`, [(req.payload as any).amendmentId])).rows[0];
        if (!a) throw new Error('amendment is no longer pending');
        const c = (await q.query(`select * from legal_contracts where id=$1 and status='active' for update`, [a.contract_id])).rows[0];
        if (!c) throw new Error('contract is no longer active');
        const end = a.new_end_date ?? c.end_date, value = a.new_value ?? c.value;
        if (end && String(end) < String(c.start_date)) throw new Error('new end date is before the start date');
        await q.query('update legal_contracts set end_date=$2, value=$3, last_alert_on=null where id=$1', [c.id, end, value]);
        const v = (await q.query('select coalesce(max(version_no),0)+1 as n from legal_contract_versions where contract_id=$1', [c.id])).rows[0].n;
        await q.query('insert into legal_contract_versions(contract_id,version_no,summary,document_ref,end_date,value,created_by) values ($1,$2,$3,$4,$5,$6,$7)', [c.id, v, a.summary, a.document_ref, end, value, a.requested_by]);
        await q.query(`update legal_contract_amendments set status='approved' where id=$1`, [a.id]);
      },
      async (q, req) => { await q.query(`update legal_contract_amendments set status='rejected' where id=$1 and status='pending'`, [(req.payload as any).amendmentId]); },
      async (q, req, actorId) => {
        const a = (await q.query('select requested_by from legal_contract_amendments where id=$1', [(req.payload as any).amendmentId])).rows[0];
        if (a?.requested_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' });
      });
  }

  private async today(q: Queryable, companyId: string) { return localDate(new Date(), await this.settings.getValue<string>(q, companyId, 'company.timezone')); }

  async create(u: AuthUser, d: ContractIn) {
    await this.authz.assert(u.id, 'contracts.manage');
    if (d.endDate && d.endDate < d.startDate) throw new BadRequestException({ code: 'contract_dates_invalid' });
    return this.db.tx(async q => {
      if (d.supplierId && !(await q.query('select 1 from suppliers where id=$1 and company_id=$2', [d.supplierId, u.companyId])).rowCount) throw new NotFoundException({ code: 'supplier_not_found' });
      if (d.merchantId && !(await q.query('select 1 from merchants where id=$1 and company_id=$2', [d.merchantId, u.companyId])).rowCount) throw new NotFoundException({ code: 'merchant_not_found' });
      const owner = d.ownerId ?? u.id;
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and status='active'`, [owner, u.companyId])).rowCount) throw new BadRequestException({ code: 'owner_invalid' });
      const no = `CT-${String((await q.query(`select nextval('legal_contract_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
      const c = (await q.query(
        `insert into legal_contracts(company_id,contract_no,title,kind,counterparty,supplier_id,merchant_id,owner_id,department_id,start_date,end_date,renewal_notice_days,value,confidential,created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
        [u.companyId, no, d.title, d.kind, d.counterparty, d.supplierId ?? null, d.merchantId ?? null, owner, d.departmentId ?? null, d.startDate, d.endDate ?? null, d.renewalNoticeDays ?? 0, d.value ?? null, !!d.confidential, u.id])).rows[0];
      await q.query('insert into legal_contract_versions(contract_id,version_no,summary,document_ref,end_date,value,created_by) values ($1,1,$2,$3,$4,$5,$6)', [c.id, d.summary, d.documentRef ?? null, d.endDate ?? null, d.value ?? null, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'contract.created', entityType: 'legal_contract', entityId: c.id, after: { contractNo: no, kind: d.kind, counterparty: d.counterparty, confidential: !!d.confidential } });
      return { id: c.id, contractNo: no, status: 'draft' };
    });
  }

  private async load(q: Queryable, u: AuthUser, id: string, lock = false) {
    const c = (await q.query(`select * from legal_contracts where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!c) throw new NotFoundException({ code: 'contract_not_found' });
    return c;
  }
  /** Confidential contracts are invisible (not found) to people who may not read them, and not even their existence is revealed. */
  private async canSee(u: AuthUser, c: { confidential: boolean; owner_id: string; created_by: string }) {
    if (!c.confidential || c.owner_id === u.id || c.created_by === u.id) return true;
    return this.authz.has(await this.authz.scopeFor(u.id, 'contracts.confidential.read'));
  }

  async submit(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'contracts.manage');
    return this.db.tx(async q => {
      const c = await this.load(q, u, id, true);
      if (c.status !== 'draft') throw new ConflictException({ code: 'contract_not_draft' });
      const req = await this.approvals.request(q, u, LEGAL_CONTRACT, { contractId: id }, { amount: c.value === null ? undefined : Number(c.value), reason: `${c.contract_no}: ${c.title}`.slice(0, 300) });
      await q.query(`update legal_contracts set status='pending_approval', approval_id=$2 where id=$1`, [id, req.id]);
      return { id, status: 'pending_approval', approvalId: req.id };
    });
  }

  async requestAmendment(u: AuthUser, id: string, d: { newEndDate?: string; newValue?: number; summary: string; documentRef?: string }) {
    await this.authz.assert(u.id, 'contracts.manage');
    if (d.newEndDate === undefined && d.newValue === undefined) throw new BadRequestException({ code: 'nothing_to_amend' });
    return this.db.tx(async q => {
      const c = await this.load(q, u, id, true);
      if (c.status !== 'active') throw new ConflictException({ code: 'contract_not_active' });
      if (d.newEndDate && d.newEndDate < String(c.start_date)) throw new BadRequestException({ code: 'contract_dates_invalid' });
      if ((await q.query(`select 1 from legal_contract_amendments where contract_id=$1 and status='pending'`, [id])).rowCount) throw new ConflictException({ code: 'amendment_pending' });
      const a = (await q.query('insert into legal_contract_amendments(contract_id,new_end_date,new_value,summary,document_ref,requested_by) values ($1,$2,$3,$4,$5,$6) returning id', [id, d.newEndDate ?? null, d.newValue ?? null, d.summary, d.documentRef ?? null, u.id])).rows[0];
      const req = await this.approvals.request(q, u, CONTRACT_AMENDMENT, { amendmentId: a.id }, { amount: d.newValue ?? (c.value === null ? undefined : Number(c.value)), reason: `${c.contract_no}: ${d.summary}`.slice(0, 300) });
      await q.query('update legal_contract_amendments set approval_id=$2 where id=$1', [a.id, req.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'contract.amendment_requested', entityType: 'legal_contract', entityId: id, after: { newEndDate: d.newEndDate, newValue: d.newValue }, reason: d.summary });
      return { amendmentId: a.id, approvalId: req.id };
    });
  }

  /** Ending a contract is a decision, so it needs the approval permission, not just the right to manage the register. */
  async terminate(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'contracts.approve');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const c = await this.load(q, u, id, true);
      if (c.status !== 'active') throw new ConflictException({ code: 'contract_not_active' });
      await q.query(`update legal_contracts set status='terminated', terminated_reason=$2, terminated_at=now() where id=$1`, [id, reason]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'contract.terminated', entityType: 'legal_contract', entityId: id, reason });
      return { id, status: 'terminated' };
    });
  }

  private readonly select = `select c.id, c.contract_no, c.title, c.kind, c.counterparty, c.owner_id, c.start_date, c.end_date, c.value::text, c.confidential, c.status,
      case when c.status='active' and c.end_date is not null and c.end_date < $2::date then 'expired' else c.status end as effective_status,
      case when c.end_date is null then null else (c.end_date - $2::date) end as days_left,
      (c.status='active' and c.end_date is not null and c.end_date - $2::date <= c.renewal_notice_days and c.end_date >= $2::date) as renewal_notice_due
    from legal_contracts c`;

  async list(u: AuthUser, f: { status?: string; kind?: string } = {}) {
    await this.authz.assertAny(u.id, 'contracts.read');
    const today = await this.today(this.db, u.companyId);
    const conf = this.authz.has(await this.authz.scopeFor(u.id, 'contracts.confidential.read'));
    return (await this.db.query(`${this.select} where c.company_id=$1 and ($3::text is null or c.status=$3) and ($4::text is null or c.kind=$4) and (not c.confidential or $5::boolean or c.owner_id=$6 or c.created_by=$6) order by c.created_at desc ${pageSql(300)}`,
      [u.companyId, today, f.status ?? null, f.kind ?? null, conf, u.id])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'contracts.read');
    const raw = await this.load(this.db, u, id);
    if (!(await this.canSee(u, raw))) throw new NotFoundException({ code: 'contract_not_found' });
    const today = await this.today(this.db, u.companyId);
    const c = (await this.db.query(`${this.select} where c.id=$1`, [id, today])).rows[0];
    c.versions = (await this.db.query('select version_no, summary, document_ref, end_date, value::text, created_by, created_at from legal_contract_versions where contract_id=$1 order by version_no', [id])).rows;
    c.amendments = (await this.db.query('select id, new_end_date, new_value::text, summary, status, requested_by, created_at from legal_contract_amendments where contract_id=$1 order by created_at', [id])).rows;
    return { ...c, supplier_id: raw.supplier_id, merchant_id: raw.merchant_id, renewal_notice_days: raw.renewal_notice_days, terminated_reason: raw.terminated_reason };
  }

  /** Active contracts ending within `days` (default from settings), soonest first. */
  async expiring(u: AuthUser, days?: number) {
    await this.authz.assertAny(u.id, 'contracts.read');
    const window = days ?? await this.settings.getValue<number>(this.db, u.companyId, 'contracts.expiry_alert_days');
    const today = await this.today(this.db, u.companyId);
    const conf = this.authz.has(await this.authz.scopeFor(u.id, 'contracts.confidential.read'));
    return (await this.db.query(`${this.select} where c.company_id=$1 and c.status='active' and c.end_date is not null and c.end_date - $2::date <= $3 and (not c.confidential or $4::boolean or c.owner_id=$5 or c.created_by=$5) order by c.end_date`, [u.companyId, today, window, conf, u.id])).rows;
  }

  /** Tells each owner about contracts that are about to end or have ended. Safe to run many times a day: each contract is announced at most once per day. */
  async runExpiryCheck(u: AuthUser) {
    await this.authz.assert(u.id, 'contracts.manage');
    return this.expiryCheckFor(u.companyId);
  }

  /** The same check without a person, for the scheduler. */
  expiryCheckFor(companyId: string) {
    const u = { companyId };
    return this.db.tx(async q => {
      const window = await this.settings.getValue<number>(q, u.companyId, 'contracts.expiry_alert_days');
      const today = await this.today(q, u.companyId);
      const rows = (await q.query(
        `select id, title, owner_id, end_date::text as end_date, (end_date - $2::date) as left from legal_contracts
          where company_id=$1 and status='active' and end_date is not null and end_date - $2::date <= $3 and (last_alert_on is null or last_alert_on < $2::date) for update`, [u.companyId, today, window])).rows;
      for (const r of rows) {
        await this.notifications.notify(q, r.owner_id, r.left < 0 ? 'contract_expired' : 'contract_expiring', { title: r.title, date: r.end_date, days: Math.abs(r.left) });
        await q.query('update legal_contracts set last_alert_on=$2 where id=$1', [r.id, today]);
      }
      return { notified: rows.length };
    });
  }
}
