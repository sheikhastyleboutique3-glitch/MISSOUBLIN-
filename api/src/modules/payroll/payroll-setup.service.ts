import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { HrAccess } from '../hr/hr-access';
import { validateRuleDef, Adjust } from './rules.engine';

export const RULE_SET = 'payroll_rule_set', ADJUSTMENT = 'payroll_adjustment', ADVANCE = 'employee_advance';
const isFirstOfMonth = (d: string) => /^\d{4}-\d{2}-01$/.test(d);

@Injectable()
export class PayrollSetupService implements OnModuleInit {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly approvals: ApprovalsService, private readonly access: HrAccess) {}

  onModuleInit() {
    this.approvals.register(RULE_SET,
      async (q, req) => {
        const r = await q.query(`update payroll_rule_sets set status='active', activated_at=now() where id=$1 and status='pending_approval' returning id`, [(req.payload as any).ruleSetId]);
        if (!r.rowCount) throw new Error('rule set is no longer pending');
      },
      async (q, req) => { await q.query(`update payroll_rule_sets set status='draft', approval_id=null where id=$1 and status='pending_approval'`, [(req.payload as any).ruleSetId]); });
    this.approvals.register(ADJUSTMENT,
      async (q, req) => { const r = await q.query(`update payroll_adjustments set status='approved' where id=$1 and status='pending' returning id`, [(req.payload as any).adjustmentId]); if (!r.rowCount) throw new Error('adjustment is no longer pending'); },
      async (q, req) => { await q.query(`update payroll_adjustments set status='rejected' where id=$1 and status='pending'`, [(req.payload as any).adjustmentId]); });
    this.approvals.register(ADVANCE,
      async (q, req) => { const r = await q.query(`update employee_advances set status='active', remaining=amount where id=$1 and status='pending' returning id`, [(req.payload as any).advanceId]); if (!r.rowCount) throw new Error('advance is no longer pending'); },
      async (q, req) => { await q.query(`update employee_advances set status='rejected' where id=$1 and status='pending'`, [(req.payload as any).advanceId]); });
  }

  // ================= rule sets =================
  async createRuleSet(u: AuthUser, d: { name: string; effectiveFrom: string; legalNote?: string }) {
    await this.authz.assert(u.id, 'payroll.rules.manage');
    return this.db.tx(async q => {
      const s = (await q.query('insert into payroll_rule_sets(company_id,name,effective_from,legal_note,created_by) values ($1,$2,$3,$4,$5) returning *', [u.companyId, d.name, d.effectiveFrom, d.legalNote ?? null, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'payroll.rule_set.created', entityType: 'payroll_rule_set', entityId: s.id, after: { name: d.name, effectiveFrom: d.effectiveFrom } });
      return s;
    });
  }

  private async draftSet(q: Queryable, u: AuthUser, id: string) {
    const s = (await q.query('select * from payroll_rule_sets where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
    if (!s) throw new NotFoundException({ code: 'rule_set_not_found' });
    if (s.status !== 'draft') throw new ConflictException({ code: 'rule_set_frozen' });
    return s;
  }

  async addRule(u: AuthUser, setId: string, d: { code: string; label: string; kind: string; calc: string; value?: number; brackets?: { upTo: number | null; rate: number }[]; baseFrom?: 'gross' | 'base_salary'; subtract?: string[]; min?: number; max?: number; statutory?: boolean; legalReference?: string; adjust?: Adjust }) {
    await this.authz.assert(u.id, 'payroll.rules.manage');
    return this.db.tx(async q => {
      await this.draftSet(q, u, setId);
      const earlier = (await q.query('select code from payroll_rules where rule_set_id=$1', [setId])).rows.map((r: any) => r.code as string);
      const def = { code: d.code, calc: d.calc as any, value: d.value ?? null, brackets: d.brackets ?? null, base: { from: d.baseFrom ?? 'gross', subtract: d.subtract ?? [] }, statutory: !!d.statutory, legalReference: d.legalReference ?? null, min: d.min ?? null, max: d.max ?? null, adjust: d.adjust ?? null };
      const err = validateRuleDef(def, earlier); if (err) throw new BadRequestException({ code: err });
      const seq = (await q.query('select coalesce(max(seq),0)+1 as n from payroll_rules where rule_set_id=$1', [setId])).rows[0].n;
      try {
        return (await q.query(
          `insert into payroll_rules(rule_set_id,seq,code,label,kind,calc,base,value,brackets,min_amount,max_amount,statutory,legal_reference,adjust) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *`,
          [setId, seq, d.code, d.label, d.kind, d.calc, JSON.stringify(def.base), def.value, def.brackets ? JSON.stringify(def.brackets) : null, def.min, def.max, def.statutory, def.legalReference, def.adjust ? JSON.stringify(def.adjust) : null])).rows[0];
      } catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'duplicate_rule_code' }); throw e; }
    });
  }

  /** Two different people must approve a rule set before any payroll can use it. */
  async submitRuleSet(u: AuthUser, setId: string) {
    await this.authz.assert(u.id, 'payroll.rules.manage');
    return this.db.tx(async q => {
      const s = await this.draftSet(q, u, setId);
      const n = (await q.query('select count(*)::int as n from payroll_rules where rule_set_id=$1', [setId])).rows[0].n;
      const req = await this.approvals.request(q, u, RULE_SET, { ruleSetId: setId }, { reason: `Rule set "${s.name}" effective ${s.effective_from} with ${n} rules` });
      try { await q.query(`update payroll_rule_sets set status='pending_approval', approval_id=$2 where id=$1`, [setId, req.id]); }
      catch (e: any) { if (e.code === '23505' || String(e.message).includes('one_live_rule_set')) throw new ConflictException({ code: 'rule_set_date_taken' }); throw e; }
      return { ruleSetId: setId, approvalId: req.id };
    });
  }

  async retireRuleSet(u: AuthUser, setId: string, reason: string) {
    await this.authz.assert(u.id, 'payroll.rules.approve');
    return this.db.tx(async q => {
      const r = await q.query(`update payroll_rule_sets set status='retired' where id=$1 and company_id=$2 and status='active' returning id`, [setId, u.companyId]);
      if (!r.rowCount) throw new NotFoundException({ code: 'rule_set_not_found' });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'payroll.rule_set.retired', entityType: 'payroll_rule_set', entityId: setId, reason });
      return { id: setId, status: 'retired' };
    });
  }

  async listRuleSets(u: AuthUser) {
    await this.authz.assert(u.id, 'payroll.read');
    const sets = (await this.db.query('select id, name, effective_from, status, legal_note, activated_at from payroll_rule_sets where company_id=$1 order by effective_from desc', [u.companyId])).rows;
    for (const s of sets) s.rules = (await this.db.query('select seq, code, label, kind, calc, base, value, brackets, min_amount, max_amount, statutory, legal_reference, adjust from payroll_rules where rule_set_id=$1 order by seq', [s.id])).rows;
    return sets;
  }

  // ================= adjustments and advances =================
  private async employee(q: Queryable, u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'payroll.prepare', {}, q);
    const e = await this.access.load(q, u.companyId, id);
    if (e.status === 'terminated') throw new ConflictException({ code: 'employee_terminated' });
    return e;
  }

  async requestAdjustment(u: AuthUser, d: { employeeId: string; periodStart: string; kind: string; label: string; amount: number }) {
    if (!isFirstOfMonth(d.periodStart)) throw new BadRequestException({ code: 'period_must_be_a_month' });
    return this.db.tx(async q => {
      await this.employee(q, u, d.employeeId);
      if ((await q.query(`select 1 from payroll_runs where company_id=$1 and period_start=$2 and status in ('reviewed','validated','approved','paid')`, [u.companyId, d.periodStart])).rowCount) throw new ConflictException({ code: 'period_locked' });
      const a = (await q.query(`insert into payroll_adjustments(company_id,employee_id,period_start,kind,label,amount,requested_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [u.companyId, d.employeeId, d.periodStart, d.kind, d.label, d.amount, u.id])).rows[0];
      const req = await this.approvals.request(q, u, ADJUSTMENT, { adjustmentId: a.id }, { amount: d.amount, reason: `${d.kind}: ${d.label}` });
      await q.query('update payroll_adjustments set approval_id=$2 where id=$1', [a.id, req.id]);
      return { adjustmentId: a.id, approvalId: req.id };
    });
  }

  async requestAdvance(u: AuthUser, d: { employeeId: string; amount: number; installment: number; reason: string }) {
    if (d.installment > d.amount) throw new BadRequestException({ code: 'installment_too_large' });
    return this.db.tx(async q => {
      const e = await this.employee(q, u, d.employeeId);
      if (e.status !== 'active') throw new ConflictException({ code: 'employee_not_active' });
      if ((await q.query(`select 1 from employee_advances where employee_id=$1 and status in ('pending','active')`, [d.employeeId])).rowCount) throw new ConflictException({ code: 'advance_already_open' });
      const a = (await q.query(`insert into employee_advances(company_id,employee_id,amount,installment,remaining,reason,requested_by) values ($1,$2,$3,$4,0,$5,$6) returning id`, [u.companyId, d.employeeId, d.amount, d.installment, d.reason, u.id])).rows[0];
      const req = await this.approvals.request(q, u, ADVANCE, { advanceId: a.id }, { amount: d.amount, reason: d.reason });
      await q.query('update employee_advances set approval_id=$2 where id=$1', [a.id, req.id]);
      return { advanceId: a.id, approvalId: req.id };
    });
  }

  async listAdvances(u: AuthUser, employeeId?: string) {
    await this.authz.assert(u.id, 'payroll.read');
    return (await this.db.query(`select id, employee_id, amount::text, installment::text, remaining::text, status, reason, created_at from employee_advances where company_id=$1 and ($2::uuid is null or employee_id=$2) order by created_at desc`, [u.companyId, employeeId ?? null])).rows;
  }
  async listAdjustments(u: AuthUser, periodStart: string) {
    await this.authz.assert(u.id, 'payroll.read');
    return (await this.db.query(`select id, employee_id, kind, label, amount::text, status from payroll_adjustments where company_id=$1 and period_start=$2 order by created_at`, [u.companyId, periodStart])).rows;
  }
}
