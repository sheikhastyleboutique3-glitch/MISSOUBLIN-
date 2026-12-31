import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { LeaveService } from '../hr/leave.service';
import { PayrollSetupService } from '../payroll/payroll-setup.service';
import { SettingsService } from './settings.service';
import { algeriaPack, FIXED_HOLIDAYS, PACK_CHECKED_ON, PAYROLL_DRAFT } from './algeria-pack';

type Outcome = { key: string; ok: boolean; code?: string; detail?: unknown };

/** Shows the proposed values with their sources, and applies only the items a person picks, each through its normal permission check. */
@Injectable()
export class CountryPackService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly settings: SettingsService,
    private readonly leave: LeaveService, private readonly payroll: PayrollSetupService) {}

  async show(u: AuthUser) {
    const current = await this.settings.getAll(u);
    return { country: 'DZ', checkedOn: PACK_CHECKED_ON, reviewed: false,
      items: algeriaPack().map(i => ({ ...i, current: i.setting ? current[i.setting] ?? null : undefined })) };
  }

  /** Each item succeeds or fails on its own (with the reason), so a missing permission for one does not hide what was done for the others. */
  async apply(u: AuthUser, d: { items: string[]; year?: number; reason: string }) {
    await this.authz.assertAny(u.id, 'settings.read');
    const pack = algeriaPack(); const known = new Set(pack.map(i => i.key));
    const keys = [...new Set(d.items)];
    if (!keys.length || keys.some(k => !known.has(k))) throw new BadRequestException({ code: 'pack_item_invalid' });
    const year = d.year ?? Number(PACK_CHECKED_ON.slice(0, 4)) + 1;
    const reason = `Algeria pack (${PACK_CHECKED_ON}): ${d.reason}`.slice(0, 500);
    const out: Outcome[] = [];
    for (const k of keys) {
      const item = pack.find(i => i.key === k)!;
      try {
        if (item.kind === 'info') { out.push({ key: k, ok: false, code: 'pack_item_info_only' }); continue; }
        if (item.kind === 'setting') { await this.settings.set(u, item.setting!, item.value, reason); out.push({ key: k, ok: true }); continue; }
        if (item.kind === 'holidays') {
          const added: string[] = [], kept: string[] = [];
          for (const h of FIXED_HOLIDAYS) {
            const day = `${year}-${h.md}`;
            try { await this.leave.addHoliday(u, day, h.name); added.push(day); } catch (e: any) { if (e?.response?.code === 'duplicate_holiday') kept.push(day); else throw e; }
          }
          out.push({ key: k, ok: true, detail: { year, added, kept } }); continue;
        }
        const set = await this.payroll.createRuleSet(u, { name: PAYROLL_DRAFT.name, effectiveFrom: `${year}-01-01`, legalNote: PAYROLL_DRAFT.legalNote });
        for (const r of PAYROLL_DRAFT.rules) await this.payroll.addRule(u, set.id, r as any);
        out.push({ key: k, ok: true, detail: { ruleSetId: set.id, status: 'draft' } });
      } catch (e: any) { out.push({ key: k, ok: false, code: e?.response?.code ?? 'failed' }); }
    }
    await this.audit.log(this.db, { companyId: u.companyId, actorId: u.id, action: 'country_pack.applied', entityType: 'country_pack', entityId: u.companyId, after: { country: 'DZ', checkedOn: PACK_CHECKED_ON, results: out }, reason: d.reason });
    return { country: 'DZ', checkedOn: PACK_CHECKED_ON, results: out };
  }
}
