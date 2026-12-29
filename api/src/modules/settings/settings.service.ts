import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

type Def = { default: unknown; validate: (v: unknown) => boolean };
const isTz = (v: unknown) => { if (typeof v !== 'string') return false; try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } };

/** Every setting must be declared here with a validator. Unknown keys are rejected. */
export const SETTING_DEFS: Record<string, Def> = {
  'company.timezone': { default: 'Africa/Algiers', validate: isTz },
  'company.default_language': { default: 'dz', validate: v => ['dz', 'ar', 'fr', 'en'].includes(v as string) },
  'security.mfa_required_for_admins': { default: false, validate: v => typeof v === 'boolean' },
  'orders.delivery_fee_dzd': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 100000 },
  'orders.min_order_dzd': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 10000000 },
  // Statutory VAT is NOT assumed. Keep 0 until the accountant confirms the applicable rate.
  'orders.tax_rate_percent': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 100 },
  // Driver pay rules are management policy: 0 until decided. The fee is snapshotted on each assignment.
  'logistics.driver_fee_dzd': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 100000 },
  'logistics.pickup_delay_min': { default: 30, validate: v => typeof v === 'number' && v >= 1 && v <= 1440 },
  'logistics.delivery_delay_min': { default: 60, validate: v => typeof v === 'number' && v >= 1 && v <= 1440 },
  // CRM segment rules are management policy (defaults are proposals).
  'crm.new_days': { default: 14, validate: v => typeof v === 'number' && v >= 1 && v <= 365 },
  'crm.active_days': { default: 30, validate: v => typeof v === 'number' && v >= 1 && v <= 365 },
  'crm.inactive_days': { default: 90, validate: v => typeof v === 'number' && v >= 1 && v <= 1000 },
  'crm.vip_orders': { default: 10, validate: v => typeof v === 'number' && v >= 1 && v <= 10000 },
  'crm.high_value_dzd': { default: 50000, validate: v => typeof v === 'number' && v >= 0 && v <= 1e9 },
  'crm.complaints_threshold': { default: 3, validate: v => typeof v === 'number' && v >= 1 && v <= 100 },
  // HR policy. Defaults are placeholders to be confirmed by management and HR; none is a legal requirement claimed by the system.
  'hr.late_grace_min': { default: 10, validate: v => typeof v === 'number' && v >= 0 && v <= 120 },
  'hr.weekend_days': { default: [5, 6], validate: v => Array.isArray(v) && v.every(d => Number.isInteger(d) && d >= 0 && d <= 6) },
  'hr.max_correction_days': { default: 14, validate: v => typeof v === 'number' && v >= 0 && v <= 90 },
  // Payroll policy. All defaults are placeholders for management/accountant to confirm; none is a legal rate.
  'hr.absence_day_divisor': { default: 30, validate: v => typeof v === 'number' && v >= 1 && v <= 31 },
  'hr.overtime_multiplier': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 5 },        // 0 = overtime is not paid until configured
  'hr.monthly_hours_divisor': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 400 },   // 0 = hourly rate not configured
  'payroll.variance_flag_pct': { default: 20, validate: v => typeof v === 'number' && v >= 0 && v <= 1000 },
  // A cash difference above this amount is flagged for management attention (placeholder, to be set by finance).
  'treasury.difference_flag_dzd': { default: 500, validate: v => typeof v === 'number' && v >= 0 && v <= 1e9 },
  // Procurement tolerances (placeholders): 0 = exact match required.
  'procurement.po_tolerance_pct': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 100 },
  'procurement.price_tolerance_pct': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 100 },
  // Contract expiry warning window (placeholder, management decides).
  'contracts.expiry_alert_days': { default: 30, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365 },
  // Compliance reminder window (placeholder, management decides).
  'fleet.document_alert_days': { default: 30, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365 },
  'governance.ack_reminder_days': { default: 7, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 90 },
  'it.due_reminder_hours': { default: 4, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 168 },
  // Off by default: switching it on lets a language model phrase answers from the insight facts, which means those aggregate facts (figures, merchant and product names) are sent to the provider configured in LLM_*.
  'insights.ai_enabled': { default: false, validate: v => typeof v === 'boolean' },
  'compliance.alert_days': { default: 14, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365 },
  // Score at or above which a risk is listed as high (likelihood x impact, 1-25). Placeholder: management decides.
  'risk.high_score': { default: 15, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 25 },
  // Loyalty. Both default to 0 = switched off. Management decides the values.
  'loyalty.points_per_100_dzd': { default: 0, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1000 },
  'loyalty.voucher_dzd_per_point': { default: 0, validate: v => typeof v === 'number' && v >= 0 && v <= 10000 },
  'loyalty.voucher_valid_days': { default: 30, validate: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365 },
  'support.reopen_days': { default: 7, validate: v => typeof v === 'number' && v >= 0 && v <= 90 },
};

@Injectable()
export class SettingsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  async getAll(actor: AuthUser) {
    await this.authz.assert(actor.id, 'settings.read');
    const rows = (await this.db.query('select key, value from settings where company_id=$1', [actor.companyId])).rows;
    const out: Record<string, unknown> = {};
    for (const [k, d] of Object.entries(SETTING_DEFS)) out[k] = d.default;
    for (const r of rows) if (r.key in out) out[r.key] = r.value;
    return out;
  }

  /** Reads one setting inside the caller's transaction (falls back to the declared default). */
  async getValue<T = unknown>(q: import('../../db/db').Queryable, companyId: string, key: string): Promise<T> {
    const r = (await q.query('select value from settings where company_id=$1 and key=$2', [companyId, key])).rows[0];
    return (r ? r.value : SETTING_DEFS[key].default) as T;
  }

  /** Reads one setting with the service's own connection (for guards and other code outside a transaction). */
  value<T = unknown>(companyId: string, key: string) { return this.getValue<T>(this.db, companyId, key); }

  async set(actor: AuthUser, key: string, value: unknown, reason: string) {
    await this.authz.assert(actor.id, 'settings.manage');
    const def = Object.prototype.hasOwnProperty.call(SETTING_DEFS, key) ? SETTING_DEFS[key] : undefined;
    if (!def) throw new BadRequestException({ code: 'unknown_setting' });
    if (!def.validate(value)) throw new BadRequestException({ code: 'invalid_setting_value' });
    // Requiring two-step verification for everyone must not lock out the person turning it on.
    if (key === 'security.mfa_required_for_admins' && value === true && !(await this.db.query('select 1 from mfa_factors where user_id=$1 and enabled', [actor.id])).rowCount) throw new ConflictException({ code: 'mfa_required_first' });
    return this.db.tx(async q => {
      const before = (await q.query('select value from settings where company_id=$1 and key=$2 for update', [actor.companyId, key])).rows[0]?.value ?? def.default;
      await q.query(
        `insert into settings(company_id,key,value,updated_by) values ($1,$2,$3,$4)
         on conflict (company_id,key) do update set value=excluded.value, updated_by=excluded.updated_by, updated_at=now()`,
        [actor.companyId, key, JSON.stringify(value), actor.id]);
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'setting.changed', entityType: 'setting', entityId: key, before: { value: before }, after: { value }, reason });
      return { key, value };
    });
  }
}
