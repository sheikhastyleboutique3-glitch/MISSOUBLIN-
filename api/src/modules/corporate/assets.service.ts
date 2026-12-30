import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { localDate } from '../../common/zoned';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';

export const ASSET_DISPOSAL = 'asset_disposal';

/**
 * Operational register of fixed assets: who has what, maintenance, disposal by approval.
 * It is NOT linked to the ledger: no depreciation is calculated and no entries are posted, because the depreciation policy is an accounting decision nobody has given yet.
 */
@Injectable()
export class AssetsService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly approvals: ApprovalsService, private readonly settings: SettingsService) {}

  onModuleInit() {
    this.approvals.register(ASSET_DISPOSAL,
      async (q, req) => { const r = await q.query(`update fixed_assets set status='disposed', disposed_at=now() where id=$1 and status='disposal_pending' returning id`, [(req.payload as any).assetId]); if (!r.rowCount) throw new Error('asset is no longer pending disposal'); },
      async (q, req) => { await q.query(`update fixed_assets set status='in_stock', disposal_reason=null, disposal_kind=null, disposal_proceeds=null where id=$1 and status='disposal_pending'`, [(req.payload as any).assetId]); });
  }

  async createCategory(u: AuthUser, d: { code: string; name: string }) {
    await this.authz.assert(u.id, 'assets.manage');
    return this.db.tx(async q => {
      if ((await q.query('select 1 from asset_categories where company_id=$1 and code=$2', [u.companyId, d.code])).rowCount) throw new ConflictException({ code: 'category_exists' });
      const r = (await q.query('insert into asset_categories(company_id,code,name) values ($1,$2,$3) returning id', [u.companyId, d.code, d.name])).rows[0];
      return { id: r.id };
    });
  }
  async categories(u: AuthUser) { await this.authz.assertAny(u.id, 'assets.read'); return (await this.db.query('select id, code, name from asset_categories where company_id=$1 order by code', [u.companyId])).rows; }

  async register(u: AuthUser, d: { name: string; categoryId: string; serialNo?: string; acquisitionDate: string; acquisitionCost: number; supplierId?: string; poId?: string; branchId?: string }) {
    await this.authz.assert(u.id, 'assets.manage');
    return this.db.tx(async q => {
      if (!(await q.query('select 1 from asset_categories where id=$1 and company_id=$2', [d.categoryId, u.companyId])).rowCount) throw new NotFoundException({ code: 'category_not_found' });
      if (d.supplierId && !(await q.query('select 1 from suppliers where id=$1 and company_id=$2', [d.supplierId, u.companyId])).rowCount) throw new NotFoundException({ code: 'supplier_not_found' });
      if (d.poId && !(await q.query('select 1 from purchase_orders where id=$1 and company_id=$2', [d.poId, u.companyId])).rowCount) throw new NotFoundException({ code: 'po_not_found' });
      if (d.serialNo && (await q.query('select 1 from fixed_assets where company_id=$1 and category_id=$2 and serial_no=$3', [u.companyId, d.categoryId, d.serialNo])).rowCount) throw new ConflictException({ code: 'serial_exists' });
      const no = `AST-${String((await q.query(`select nextval('asset_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
      const a = (await q.query(`insert into fixed_assets(company_id,asset_no,name,category_id,serial_no,acquisition_date,acquisition_cost,supplier_id,po_id,branch_id,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
        [u.companyId, no, d.name, d.categoryId, d.serialNo ?? null, d.acquisitionDate, d.acquisitionCost, d.supplierId ?? null, d.poId ?? null, d.branchId ?? null, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'asset.registered', entityType: 'fixed_asset', entityId: a.id, after: { assetNo: no, cost: d.acquisitionCost } });
      return { id: a.id, assetNo: no };
    });
  }

  private async lock(q: Queryable, u: AuthUser, id: string) {
    const a = (await q.query('select * from fixed_assets where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!a) throw new NotFoundException({ code: 'asset_not_found' });
    return a;
  }

  async assign(u: AuthUser, id: string, d: { employeeId: string; conditionOut: string }) {
    await this.authz.assert(u.id, 'assets.manage');
    return this.db.tx(async q => {
      const a = await this.lock(q, u, id);
      if (a.status !== 'in_stock') throw new ConflictException({ code: 'asset_not_available', status: a.status });
      const e = (await q.query('select status from employees where id=$1 and company_id=$2', [d.employeeId, u.companyId])).rows[0];
      if (!e) throw new NotFoundException({ code: 'employee_not_found' });
      if (e.status !== 'active') throw new ConflictException({ code: 'employee_not_active' });
      await q.query('insert into asset_assignments(asset_id,employee_id,assigned_by,condition_out) values ($1,$2,$3,$4)', [id, d.employeeId, u.id, d.conditionOut]);
      await q.query(`update fixed_assets set status='assigned' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'asset.assigned', entityType: 'fixed_asset', entityId: id, after: { employeeId: d.employeeId, condition: d.conditionOut } });
      return { id, status: 'assigned' };
    });
  }

  async takeBack(u: AuthUser, id: string, d: { conditionIn: string }) {
    await this.authz.assert(u.id, 'assets.manage');
    return this.db.tx(async q => {
      const a = await this.lock(q, u, id);
      if (a.status !== 'assigned') throw new ConflictException({ code: 'asset_not_assigned' });
      await q.query('update asset_assignments set returned_at=now(), returned_to=$2, condition_in=$3 where asset_id=$1 and returned_at is null', [id, u.id, d.conditionIn]);
      await q.query(`update fixed_assets set status='in_stock' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'asset.returned', entityType: 'fixed_asset', entityId: id, after: { condition: d.conditionIn } });
      return { id, status: 'in_stock' };
    });
  }

  async openMaintenance(u: AuthUser, id: string, d: { kind: 'preventive' | 'repair'; description: string }) {
    await this.authz.assert(u.id, 'assets.manage');
    return this.db.tx(async q => {
      const a = await this.lock(q, u, id);
      if (a.status !== 'in_stock') throw new ConflictException({ code: 'asset_not_available', status: a.status }); // take it back first
      const m = (await q.query('insert into asset_maintenance(asset_id,kind,description,opened_by,status_before) values ($1,$2,$3,$4,$5) returning id', [id, d.kind, d.description, u.id, a.status])).rows[0];
      await q.query(`update fixed_assets set status='in_maintenance' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'asset.maintenance_opened', entityType: 'fixed_asset', entityId: id, after: { kind: d.kind } });
      return { id: m.id, status: 'in_maintenance' };
    });
  }

  async closeMaintenance(u: AuthUser, id: string, d: { cost?: number; nextDueOn?: string }) {
    await this.authz.assert(u.id, 'assets.manage');
    return this.db.tx(async q => {
      const a = await this.lock(q, u, id);
      if (a.status !== 'in_maintenance') throw new ConflictException({ code: 'asset_not_in_maintenance' });
      await q.query('update asset_maintenance set closed_at=now(), cost=$2, next_due_on=$3 where asset_id=$1 and closed_at is null', [id, d.cost ?? null, d.nextDueOn ?? null]);
      await q.query(`update fixed_assets set status='in_stock' where id=$1`, [id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'asset.maintenance_closed', entityType: 'fixed_asset', entityId: id, after: { cost: d.cost, nextDueOn: d.nextDueOn } });
      return { id, status: 'in_stock' };
    });
  }

  /** Only an asset that is in stock can be disposed of: a person must return it and maintenance must end first. */
  async requestDisposal(u: AuthUser, id: string, d: { kind: 'sold' | 'scrapped' | 'lost' | 'donated'; reason: string; proceeds?: number }) {
    await this.authz.assert(u.id, 'assets.dispose.request');
    return this.db.tx(async q => {
      const a = await this.lock(q, u, id);
      if (a.status !== 'in_stock') throw new ConflictException({ code: 'asset_not_available', status: a.status });
      await q.query(`update fixed_assets set status='disposal_pending', disposal_kind=$2, disposal_reason=$3, disposal_proceeds=$4 where id=$1`, [id, d.kind, d.reason, d.proceeds ?? null]);
      const req = await this.approvals.request(q, u, ASSET_DISPOSAL, { assetId: id }, { amount: Number(a.acquisition_cost), reason: `${a.asset_no} ${d.kind}: ${d.reason}`.slice(0, 300) });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'asset.disposal_requested', entityType: 'fixed_asset', entityId: id, after: { kind: d.kind, proceeds: d.proceeds }, reason: d.reason, approvalId: req.id });
      return { id, status: 'disposal_pending', approvalId: req.id };
    });
  }

  async list(u: AuthUser, f: { status?: string; categoryId?: string; branchId?: string } = {}) {
    await this.authz.assertAny(u.id, 'assets.read');
    return (await this.db.query(
      `select a.id, a.asset_no, a.name, a.category_id, a.serial_no, a.status, a.branch_id, a.acquisition_date, a.acquisition_cost::text,
              (select e.full_name from asset_assignments s join employees e on e.id=s.employee_id where s.asset_id=a.id and s.returned_at is null) as held_by
         from fixed_assets a where a.company_id=$1 and ($2::text is null or a.status=$2) and ($3::uuid is null or a.category_id=$3) and ($4::uuid is null or a.branch_id=$4) order by a.asset_no ${pageSql(500)}`,
      [u.companyId, f.status ?? null, f.categoryId ?? null, f.branchId ?? null])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'assets.read');
    const a = (await this.db.query('select * from fixed_assets where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!a) throw new NotFoundException({ code: 'asset_not_found' });
    a.assignments = (await this.db.query('select s.id, s.employee_id, e.full_name, s.assigned_at, s.condition_out, s.returned_at, s.condition_in from asset_assignments s join employees e on e.id=s.employee_id where s.asset_id=$1 order by s.assigned_at', [id])).rows;
    a.maintenance = (await this.db.query('select id, kind, description, opened_at, closed_at, cost::text, next_due_on from asset_maintenance where asset_id=$1 order by opened_at', [id])).rows;
    return a;
  }

  /** What an employee currently holds: needed before final pay or a termination. */
  /** Who an asset can be handed to: active employees, id and name only. */
  async holders(u: AuthUser) {
    await this.authz.assert(u.id, 'assets.manage');
    return (await this.db.query(`select id, full_name, employee_no from employees where company_id=$1 and status = 'active' order by full_name`, [u.companyId])).rows;
  }

  async heldBy(u: AuthUser, employeeId: string) {
    await this.authz.assertAny(u.id, 'assets.read');
    return (await this.db.query(`select a.id, a.asset_no, a.name, s.assigned_at, s.condition_out from asset_assignments s join fixed_assets a on a.id=s.asset_id where s.employee_id=$1 and a.company_id=$2 and s.returned_at is null order by s.assigned_at`, [employeeId, u.companyId])).rows;
  }

  /** Assets whose last completed maintenance set a next-due date that is within `days` (or already past). */
  async maintenanceDue(u: AuthUser, days = 30) {
    await this.authz.assertAny(u.id, 'assets.read');
    const today = localDate(new Date(), await this.settings.getValue<string>(this.db, u.companyId, 'company.timezone'));
    return (await this.db.query(
      `select a.id, a.asset_no, a.name, m.next_due_on, (m.next_due_on - $2::date) as days_left from fixed_assets a
         join lateral (select next_due_on from asset_maintenance where asset_id=a.id and closed_at is not null order by closed_at desc limit 1) m on m.next_due_on is not null
        where a.company_id=$1 and a.status <> 'disposed' and m.next_due_on - $2::date <= $3 order by m.next_due_on`, [u.companyId, today, days])).rows;
  }
}
