import { Db } from '../../db/db';
import { hashPassword } from '../../common/password';
import { seedOrderTransitions } from '../orders/orders.service';
import { DEFAULT_ROLES, PERMISSIONS } from '../../common/permissions';

export async function syncPermissions(db: Db) {
  for (const [code, description] of Object.entries(PERMISSIONS)) {
    await db.query('insert into permissions(code, description) values ($1,$2) on conflict (code) do update set description = excluded.description', [code, description]);
  }
  // The CEO role is defined as "every permission": newly added codes reach it automatically at startup.
  await db.query(`insert into role_permissions(role_id, permission_code)
                  select r.id, p.code from roles r cross join permissions p where r.code = 'ceo' on conflict do nothing`);
}

/** One-time setup of a company: HQ branch, default roles, approval policies and the first CEO user. */
export async function bootstrapCompany(db: Db, o: { companyName: string; hqName?: string; ownerEmail: string; ownerName: string; ownerPassword: string }) {
  if (o.ownerPassword.length < 12) throw new Error('owner password must be at least 12 characters');
  await syncPermissions(db);
  const hash = await hashPassword(o.ownerPassword);
  return db.tx(async q => {
    if ((await q.query('select 1 from companies limit 1')).rowCount) throw new Error('company already bootstrapped');
    const c = (await q.query('insert into companies(name) values ($1) returning id', [o.companyName])).rows[0];
    const hq = (await q.query('insert into branches(company_id, code, name, is_hq) values ($1,$2,$3,true) returning id', [c.id, 'HQ', o.hqName ?? 'Headquarters'])).rows[0];
    const roleIds: Record<string, string> = {};
    for (const [code, r] of Object.entries(DEFAULT_ROLES)) {
      const row = (await q.query('insert into roles(company_id, code, name) values ($1,$2,$3) returning id', [c.id, code, r.name])).rows[0];
      roleIds[code] = row.id;
      for (const p of r.permissions) await q.query('insert into role_permissions(role_id, permission_code) values ($1,$2)', [row.id, p]);
    }
    // Role assignments need one approver with identity.roles.approve (level 1).
    await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,'role_assignment',1,'identity.roles.approve',null)`, [c.id]);
    await seedOrderTransitions(q, c.id);
    // Inventory adjustments: proposal only. Up to 50,000 DZD one approver, above that a second one. Management should confirm the limit.
    for (const type of ['inventory_adjustment', 'inventory_count']) {
      await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,$2,1,'inventory.adjustments.approve',50000)`, [c.id, type]);
      await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,$2,2,'approvals.approve.l2',null)`, [c.id, type]);
    }
    // Refunds: proposal only. Up to 5,000 DZD one approver, above that a second one. Management should confirm the limit.
    await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,'refund',1,'refunds.approve.l1',5000)`, [c.id]);
    await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,'refund',2,'approvals.approve.l2',null)`, [c.id]);
    // HR approvals: proposal only. Each is a single level; management can add levels or amount limits as policy data.
    for (const [type, perm] of [['contract_activation', 'hr.contracts.approve'], ['employee_transfer', 'hr.transfer.approve'], ['employee_termination', 'hr.terminate.approve'], ['attendance_correction', 'hr.attendance.approve']]) {
      await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,$2,1,$3,null)`, [c.id, type, perm]);
    }
    // Payroll approvals: proposals. Rule sets need two different people (they carry legal consequences); the rest need one.
    await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount, always_escalate) values ($1,'payroll_rule_set',1,'payroll.rules.approve',null,true)`, [c.id]);
    await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,'payroll_rule_set',2,'approvals.approve.l2',null)`, [c.id]);
    for (const [type, perm] of [['payroll_run', 'payroll.approve'], ['payroll_adjustment', 'payroll.adjustments.approve'], ['employee_advance', 'payroll.advances.approve']]) {
      await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,$2,1,$3,null)`, [c.id, type, perm]);
    }
    // Settlement approvals: proposals, one level each. Management can add levels or amount limits as policy data.
    for (const [type, perm] of [['merchant_settlement', 'settlements.approve'], ['driver_settlement', 'settlements.approve'], ['merchant_adjustment', 'settlements.adjust.approve'], ['driver_adjustment', 'settlements.adjust.approve']]) {
      await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,$2,1,$3,null)`, [c.id, type, perm]);
    }
    // Procurement approvals: proposals. Purchase requests: one approver up to 100,000 DZD, a second above. Invoices and exceptions: one approver.
    await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,'purchase_request',1,'procurement.pr.approve',100000)`, [c.id]);
    await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,'purchase_request',2,'approvals.approve.l2',null)`, [c.id]);
    // Contracts and asset disposals: one approver each. Management may add levels or amount limits as data.
    for (const [type, perm] of [['legal_contract', 'contracts.approve'], ['legal_contract_amendment', 'contracts.approve'], ['asset_disposal', 'assets.dispose.approve'], ['policy_publication', 'governance.publish'], ['risk_acceptance', 'risks.accept'], ['finding_acceptance', 'risks.accept'], ['it_change', 'it.change.approve'], ['promotion', 'promotions.approve']]) {
      await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,$2,1,$3,null)`, [c.id, type, perm]);
    }
    for (const [type, perm] of [['supplier_invoice', 'procurement.invoice.approve'], ['invoice_exception', 'procurement.invoice.override']]) {
      await q.query(`insert into approval_policies(company_id, type, level, required_permission, up_to_amount) values ($1,$2,1,$3,null)`, [c.id, type, perm]);
    }
    const u = (await q.query(
      'insert into users(company_id, email, full_name, password_hash) values ($1,$2,$3,$4) returning id',
      [c.id, o.ownerEmail.trim().toLowerCase(), o.ownerName, hash])).rows[0];
    await q.query(`insert into user_roles(user_id, role_id, scope_type) values ($1,$2,'company')`, [u.id, roleIds.ceo]);
    await q.query(
      `insert into audit_events(company_id, actor_id, action, entity_type, entity_id, after) values ($1,null,'company.bootstrap','company',$2,$3)`,
      [c.id, String(c.id), JSON.stringify({ hqBranchId: hq.id, ownerId: u.id })]);
    return { companyId: c.id, hqBranchId: hq.id, ownerId: u.id, roleIds };
  });
}
