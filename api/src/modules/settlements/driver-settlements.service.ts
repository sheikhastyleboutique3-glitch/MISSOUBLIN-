import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { localDate } from '../../common/zoned';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { JournalService } from '../accounting/journal.service';
import { TreasuryService } from '../accounting/treasury.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { DriversService } from '../logistics/drivers.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

export const DRIVER_SETTLEMENT = 'driver_settlement', DRIVER_ADJUSTMENT = 'driver_adjustment';

/** Driver pay: the fee snapshotted on each delivered assignment, plus approved bonuses, minus deductions that cite a contractual basis. Cash the driver holds is handled separately (handover). */
@Injectable()
export class DriverSettlementsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService,
    private readonly journal: JournalService, private readonly treasury: TreasuryService, private readonly settings: SettingsService, private readonly notifications: NotificationsService, private readonly drivers: DriversService) {}

  onModuleInit() {
    this.approvals.register(DRIVER_SETTLEMENT,
      async (q, req) => { const r = await q.query(`update driver_settlements set status='approved', approved_at=now() where id=$1 and status='pending_approval' returning id`, [(req.payload as any).settlementId]); if (!r.rowCount) throw new Error('settlement is no longer pending'); },
      async (q, req) => { await q.query(`update driver_settlements set status='draft', approval_id=null where id=$1 and status='pending_approval'`, [(req.payload as any).settlementId]); },
      async (q, req, actorId) => { const s = (await q.query('select created_by from driver_settlements where id=$1', [(req.payload as any).settlementId])).rows[0]; if (s?.created_by === actorId) throw new ForbiddenException({ code: 'separation_of_duties' }); });
    this.approvals.register(DRIVER_ADJUSTMENT,
      async (q, req) => { const r = await q.query(`update driver_adjustments set status='approved' where id=$1 and status='pending' returning id`, [(req.payload as any).adjustmentId]); if (!r.rowCount) throw new Error('adjustment is no longer pending'); },
      async (q, req) => { await q.query(`update driver_adjustments set status='rejected' where id=$1 and status='pending'`, [(req.payload as any).adjustmentId]); });
  }

  async requestAdjustment(u: AuthUser, d: { driverId: string; kind: 'bonus' | 'deduction'; amount: number; reason: string; authorizationRef?: string }) {
    await this.authz.assert(u.id, 'settlements.prepare');
    if (d.kind === 'deduction' && (!d.authorizationRef || d.authorizationRef.trim().length < 3)) throw new BadRequestException({ code: 'deduction_basis_required' });
    return this.db.tx(async q => {
      if (!(await q.query('select 1 from drivers where user_id=$1 and company_id=$2', [d.driverId, u.companyId])).rowCount) throw new NotFoundException({ code: 'driver_not_found' });
      const a = (await q.query(`insert into driver_adjustments(company_id,driver_id,kind,amount,reason,authorization_ref,requested_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [u.companyId, d.driverId, d.kind, d.amount, d.reason, d.authorizationRef ?? null, u.id])).rows[0];
      const req = await this.approvals.request(q, u, DRIVER_ADJUSTMENT, { adjustmentId: a.id }, { amount: d.amount, reason: `${d.kind}: ${d.reason}` });
      await q.query('update driver_adjustments set approval_id=$2 where id=$1', [a.id, req.id]);
      return { adjustmentId: a.id, approvalId: req.id };
    });
  }

  private async calc(q: Queryable, companyId: string, driverId: string, upTo: string) {
    const items = (await q.query(
      `select a.id, a.driver_fee from delivery_assignments a join orders o on o.id=a.order_id where a.driver_id=$1 and o.company_id=$2 and a.status='delivered' and a.completed_at::date <= $3
          and not exists (select 1 from driver_settlement_items i where i.assignment_id=a.id) order by a.completed_at`, [driverId, companyId, upTo])).rows;
    const adj = (await q.query(`select id, kind, amount from driver_adjustments where driver_id=$1 and company_id=$2 and status='approved' and settlement_id is null`, [driverId, companyId])).rows;
    const fees = items.reduce((s: number, i: any) => s + toCents(i.driver_fee), 0);
    const bonuses = adj.filter((a: any) => a.kind === 'bonus').reduce((s: number, a: any) => s + toCents(a.amount), 0), deductions = adj.filter((a: any) => a.kind === 'deduction').reduce((s: number, a: any) => s + toCents(a.amount), 0);
    return { items, adj, deliveries: items.length, fees, bonuses, deductions, net: fees + bonuses - deductions };
  }
  private out(c: { deliveries: number; fees: number; bonuses: number; deductions: number; net: number }) { return { deliveries: c.deliveries, fees: fromCents(c.fees), bonuses: fromCents(c.bonuses), deductions: fromCents(c.deductions), net: fromCents(c.net) }; }

  /** Without a date, "up to today" means today in the COMPANY's time zone (the zone the ledger dates are in), not in UTC. */
  async preview(u: AuthUser, driverId: string, upToIn?: string) {
    await this.authz.assert(u.id, 'settlements.read');
    if (upToIn !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(upToIn)) throw new BadRequestException({ code: 'period_invalid' });
    const upTo = upToIn ?? localDate(new Date(), await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone'));
    if (!(await this.db.query('select 1 from drivers where user_id=$1 and company_id=$2', [driverId, u.companyId])).rowCount) throw new NotFoundException({ code: 'driver_not_found' });
    return this.out(await this.calc(this.db, u.companyId, driverId, upTo));
  }

  async create(u: AuthUser, driverId: string, upTo: string) {
    await this.authz.assert(u.id, 'settlements.prepare');
    return this.db.tx(async q => {
      if (!(await q.query('select 1 from drivers where user_id=$1 and company_id=$2 for update', [driverId, u.companyId])).rowCount) throw new NotFoundException({ code: 'driver_not_found' });
      if ((await q.query(`select 1 from driver_settlements where driver_id=$1 and status in ('draft','pending_approval','approved')`, [driverId])).rowCount) throw new ConflictException({ code: 'settlement_open' });
      const c = await this.calc(q, u.companyId, driverId, upTo);
      if (c.net <= 0) throw new ConflictException({ code: 'nothing_payable', net: fromCents(c.net) });
      const s = (await q.query(`insert into driver_settlements(company_id,driver_id,up_to,deliveries,fees,bonuses,deductions,net,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [u.companyId, driverId, upTo, c.deliveries, fromCents(c.fees), fromCents(c.bonuses), fromCents(c.deductions), fromCents(c.net), u.id])).rows[0];
      for (const i of c.items) await q.query('insert into driver_settlement_items(settlement_id,assignment_id,fee) values ($1,$2,$3)', [s.id, i.id, i.driver_fee]);
      for (const a of c.adj) await q.query('update driver_adjustments set settlement_id=$2 where id=$1', [a.id, s.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'settlement.driver.created', entityType: 'driver_settlement', entityId: s.id, after: { driverId, ...this.out(c) } });
      return { id: s.id, ...this.out(c) };
    });
  }

  private async lock(q: Queryable, u: AuthUser, id: string) {
    const s = (await q.query('select * from driver_settlements where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!s) throw new NotFoundException({ code: 'settlement_not_found' });
    return s;
  }
  async submit(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'settlements.prepare');
    return this.db.tx(async q => {
      const s = await this.lock(q, u, id); if (s.status !== 'draft') throw new ConflictException({ code: 'settlement_not_draft' });
      const req = await this.approvals.request(q, u, DRIVER_SETTLEMENT, { settlementId: id }, { amount: Number(s.net), reason: `Driver settlement up to ${String(s.up_to).slice(0, 10)}` });
      await q.query(`update driver_settlements set status='pending_approval', approval_id=$2 where id=$1`, [id, req.id]);
      return { id, status: 'pending_approval', approvalId: req.id };
    });
  }
  async cancel(u: AuthUser, id: string, reason: string) {
    await this.authz.assert(u.id, 'settlements.prepare');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const s = await this.lock(q, u, id); if (!['draft', 'pending_approval'].includes(s.status)) throw new ConflictException({ code: 'settlement_locked' });
      await q.query('delete from driver_settlement_items where settlement_id=$1', [id]); await q.query('update driver_adjustments set settlement_id=null where settlement_id=$1', [id]);
      await q.query(`update driver_settlements set status='cancelled' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'settlement.driver.cancelled', entityType: 'driver_settlement', entityId: id, reason });
      return { id, status: 'cancelled' };
    });
  }
  async pay(u: AuthUser, id: string, d: { method: 'cash' | 'bank'; sourceAccountId: string; reference: string }) {
    await this.authz.assert(u.id, 'settlements.pay');
    return this.db.tx(async q => {
      const s = await this.lock(q, u, id);
      if (s.status !== 'approved') throw new ConflictException({ code: 'settlement_not_approved' });
      if (s.created_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      const net = toCents(s.net), fees = toCents(s.fees) + toCents(s.bonuses), ded = toCents(s.deductions);
      const session = await this.treasury.resolvePaymentSource(q, u.companyId, d.sourceAccountId, d.method, net);
      const tz = await this.settings.getValue<string>(q, u.companyId, 'company.timezone');
      const lines = [{ accountId: await this.journal.mapped(q, u.companyId, 'driver_cost_expense'), debitCents: fees, memo: 'Delivery fees and bonuses' },
        ...(ded > 0 ? [{ accountId: await this.journal.mapped(q, u.companyId, 'driver_deduction_recovery'), creditCents: ded, memo: 'Authorized deductions' }] : []),
        { accountId: d.sourceAccountId, creditCents: net }];
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: localDate(new Date(), tz), memo: `Driver settlement paid (${d.reference})`, sourceType: 'driver_settlement', sourceId: id, userId: u.id, lines });
      await this.treasury.recordCashPayment(q, session, net, `Driver settlement ${id}`, e.id, u.id);
      await q.query(`update driver_settlements set status='paid', paid_by=$2, paid_at=now(), payment_method=$3, payment_reference=$4, entry_id=$5 where id=$1`, [id, u.id, d.method, d.reference, e.id]);
      await this.notifications.notify(q, s.driver_id, 'earnings_paid', { amount: fromCents(net) });
      return { id, status: 'paid', entryNo: e.entryNo };
    });
  }

  /** Drivers that can be settled, for the picker: id and name only. */
  async parties(u: AuthUser) {
    await this.authz.assert(u.id, 'settlements.read');
    return (await this.db.query(`select d.user_id as id, us.full_name as name, d.status from drivers d join users us on us.id=d.user_id where d.company_id=$1 order by us.full_name`, [u.companyId])).rows;
  }

  async list(u: AuthUser, driverId?: string) {
    await this.authz.assert(u.id, 'settlements.read');
    return (await this.db.query(`select s.id, s.driver_id, us.full_name as driver_name, s.up_to, s.status, s.deliveries, s.fees::text, s.bonuses::text, s.deductions::text, s.net::text, s.created_by, s.paid_at from driver_settlements s join users us on us.id=s.driver_id where s.company_id=$1 and ($2::uuid is null or s.driver_id=$2) order by s.created_at desc ${pageSql(200)}`, [u.companyId, driverId ?? null])).rows;
  }
  async get(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'settlements.read');
    const s = (await this.db.query('select * from driver_settlements where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!s) throw new NotFoundException({ code: 'settlement_not_found' });
    s.adjustments = (await this.db.query('select kind, amount::text, reason, authorization_ref from driver_adjustments where settlement_id=$1', [id])).rows;
    return s;
  }

  /** The driver's own view: what is waiting to be paid, and what has been paid. */
  async mine(u: AuthUser) {
    await this.drivers.self(u, { approved: false });
    const c = await this.calc(this.db, u.companyId, u.id, '9999-12-31');
    const paid = (await this.db.query(`select id, up_to, deliveries, fees::text, bonuses::text, deductions::text, net::text, paid_at, payment_reference from driver_settlements where driver_id=$1 and status='paid' order by paid_at desc`, [u.id])).rows;
    return { pending: { ...this.out(c), note: 'Not yet in a settlement. Bonuses and deductions count only after approval.' }, settlements: paid };
  }
}
