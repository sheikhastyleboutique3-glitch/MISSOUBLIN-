import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { toCents } from '../../common/money';
import { PermissionDenied } from '../../common/errors';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { JournalService, LineIn } from './journal.service';

export const MAPPING_KEYS = [
  'cash_with_drivers', 'merchant_payable', 'commission_revenue', 'delivery_revenue', 'tax_payable', 'cash_over_short', 'refund_expense',
  'salary_expense', 'employer_charges_expense', 'employer_charges_payable', 'payroll_withholdings_payable', 'advances_receivable', 'payroll_bank', 'payroll_cash',
  'driver_cost_expense', 'driver_deduction_recovery', 'inventory_asset', 'goods_received_not_invoiced', 'supplier_payable', 'input_tax_receivable', 'purchase_price_variance', 'promotion_expense',
] as const;
const dup = (e: any) => e.code === '23505' || String(e.message).includes('unique');
const NORMAL_DEBIT = new Set(['asset', 'expense']);

@Injectable()
export class AccountingService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly journal: JournalService) {}

  // ---------- chart of accounts and mappings (entered by the accountant; none is preloaded) ----------
  async createAccount(u: AuthUser, d: { code: string; name: string; type: string; parentId?: string; allowPosting?: boolean }) {
    await this.authz.assert(u.id, 'accounting.manage');
    return this.db.tx(async q => {
      if (d.parentId && !(await q.query('select 1 from accounts where id=$1 and company_id=$2', [d.parentId, u.companyId])).rowCount) throw new BadRequestException({ code: 'unknown_account' });
      let a; try { a = (await q.query('insert into accounts(company_id,code,name,type,parent_id,allow_posting) values ($1,$2,$3,$4,$5,$6) returning *', [u.companyId, d.code, d.name, d.type, d.parentId ?? null, d.allowPosting ?? true])).rows[0]; }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_account_code' }); throw e; }
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'account.created', entityType: 'account', entityId: a.id, after: a });
      return a;
    });
  }
  async setActive(u: AuthUser, id: string, active: boolean) {
    await this.authz.assert(u.id, 'accounting.manage');
    const r = await this.db.query('update accounts set active=$3 where id=$1 and company_id=$2 returning id, active', [id, u.companyId, active]);
    if (!r.rowCount) throw new NotFoundException({ code: 'account_not_found' });
    return r.rows[0]; // accounts are deactivated, never deleted: their history stays
  }
  /** Accounts that can receive postings, for pickers in cash, refund and settlement screens. Codes and names only: no balances. */
  async postableAccounts(u: AuthUser) {
    const perms = ['accounting.read', 'treasury.cash', 'treasury.manage', 'refunds.pay', 'settlements.prepare', 'settlements.pay', 'procurement.pr.create', 'procurement.po.manage'];
    let ok = false; for (const p of perms) if (this.authz.has(await this.authz.scopeFor(u.id, p))) { ok = true; break; }
    if (!ok) throw new PermissionDenied('accounting.read');
    return (await this.db.query('select id, code, name, type from accounts where company_id=$1 and allow_posting and active order by code', [u.companyId])).rows;
  }

  async listAccounts(u: AuthUser) { await this.authz.assert(u.id, 'accounting.read'); return (await this.db.query('select * from accounts where company_id=$1 order by code', [u.companyId])).rows; }

  async setMapping(u: AuthUser, key: string, accountId: string) {
    await this.authz.assert(u.id, 'accounting.manage');
    if (!(MAPPING_KEYS as readonly string[]).includes(key)) throw new BadRequestException({ code: 'unknown_mapping_key' });
    return this.db.tx(async q => {
      const a = (await q.query('select id, type, allow_posting, active from accounts where id=$1 and company_id=$2', [accountId, u.companyId])).rows[0];
      if (!a || !a.allow_posting || !a.active) throw new BadRequestException({ code: 'account_not_postable' });
      const before = (await q.query('select account_id from posting_mappings where company_id=$1 and key=$2', [u.companyId, key])).rows[0];
      await q.query('insert into posting_mappings(company_id,key,account_id) values ($1,$2,$3) on conflict (company_id,key) do update set account_id=excluded.account_id', [u.companyId, key, accountId]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'mapping.set', entityType: 'posting_mapping', entityId: key, before, after: { accountId } });
      return { key, accountId };
    });
  }
  async mappings(u: AuthUser) {
    await this.authz.assert(u.id, 'accounting.read');
    const set = new Map((await this.db.query('select m.key, a.code, a.name from posting_mappings m join accounts a on a.id=m.account_id where m.company_id=$1', [u.companyId])).rows.map((r: any) => [r.key, r]));
    return MAPPING_KEYS.map(k => ({ key: k, account: set.get(k) ?? null }));
  }

  // ---------- periods ----------
  async periods(u: AuthUser) { await this.authz.assert(u.id, 'accounting.read'); return (await this.db.query('select * from accounting_periods where company_id=$1 order by start_date desc', [u.companyId])).rows; }

  /** Closing is final: a closed month accepts no new entries. Months close in order, and only with no drafts left. */
  async closePeriod(u: AuthUser, start: string) {
    await this.authz.assert(u.id, 'accounting.close');
    return this.db.tx(async q => {
      const p = (await q.query('select * from accounting_periods where company_id=$1 and start_date=$2 for update', [u.companyId, start])).rows[0];
      if (!p) throw new NotFoundException({ code: 'period_not_found' });
      if (p.status === 'closed') throw new ConflictException({ code: 'period_closed' });
      if ((await q.query(`select 1 from accounting_periods where company_id=$1 and start_date < $2 and status='open'`, [u.companyId, start])).rowCount) throw new ConflictException({ code: 'earlier_period_open' });
      if ((await q.query(`select 1 from journal_entries where period_id=$1 and status='draft'`, [p.id])).rowCount) throw new ConflictException({ code: 'draft_entries_exist' });
      await q.query(`update accounting_periods set status='closed', closed_by=$2, closed_at=now() where id=$1`, [p.id, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'period.closed', entityType: 'accounting_period', entityId: p.id, after: { start } });
      return { start, status: 'closed' };
    });
  }

  // ---------- manual entries: created by one person, posted by another ----------
  async createEntry(u: AuthUser, d: { date: string; memo: string; lines: { accountId: string; debit?: number; credit?: number; memo?: string }[] }) {
    await this.authz.assert(u.id, 'accounting.entry');
    return this.db.tx(async q => {
      const lines: LineIn[] = d.lines.map(l => ({ accountId: l.accountId, debitCents: toCents(l.debit ?? 0), creditCents: toCents(l.credit ?? 0), memo: l.memo }));
      const id = await this.journal.createDraft(q, { companyId: u.companyId, date: d.date, memo: d.memo, sourceType: 'manual', userId: u.id, lines });
      return { id, status: 'draft' };
    });
  }
  async postEntry(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'accounting.post');
    return this.db.tx(async q => {
      const e = (await q.query('select * from journal_entries where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
      if (!e) throw new NotFoundException({ code: 'entry_not_found' });
      if (e.status !== 'draft') throw new ConflictException({ code: 'entry_not_draft' });
      if (e.created_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' }); // whoever wrote a manual entry cannot post it
      const r = await this.journal.post(q, u.companyId, id, u.id);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'journal.posted', entityType: 'journal_entry', entityId: id, after: { entryNo: r.entryNo, source: 'manual' } });
      return r;
    });
  }
  async deleteDraft(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'accounting.entry');
    return this.db.tx(async q => {
      const e = (await q.query(`select * from journal_entries where id=$1 and company_id=$2 and status='draft' and created_by=$3 for update`, [id, u.companyId, u.id])).rows[0];
      if (!e) throw new NotFoundException({ code: 'entry_not_found' });
      await q.query('delete from journal_lines where entry_id=$1', [id]); await q.query('delete from journal_entries where id=$1', [id]);
      return { deleted: true };
    });
  }
  async reverseEntry(u: AuthUser, id: string, date: string, reason: string) {
    await this.authz.assert(u.id, 'accounting.post');
    if (!reason || reason.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(q => this.journal.reverse(q, u.companyId, id, u.id, date, reason));
  }
  async getEntry(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'accounting.read');
    const e = (await this.db.query('select * from journal_entries where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!e) throw new NotFoundException({ code: 'entry_not_found' });
    e.lines = (await this.db.query(`select l.line_no, a.code, a.name, l.debit::text, l.credit::text, l.memo, l.party_type, l.party_id from journal_lines l join accounts a on a.id=l.account_id where l.entry_id=$1 order by l.line_no`, [id])).rows;
    return e;
  }
  async listEntries(u: AuthUser, f: { from?: string; to?: string; status?: string; sourceType?: string }) {
    await this.authz.assert(u.id, 'accounting.read');
    return (await this.db.query(
      `select id, entry_no, entry_date, status, source_type, memo, reverses_entry_id, reversed_by_entry_id from journal_entries where company_id=$1
         and ($2::date is null or entry_date >= $2) and ($3::date is null or entry_date <= $3) and ($4::text is null or status=$4) and ($5::text is null or source_type=$5) order by entry_date desc, created_at desc ${pageSql(500)}`,
      [u.companyId, f.from ?? null, f.to ?? null, f.status ?? null, f.sourceType ?? null])).rows;
  }

  // ---------- reports (posted entries only) ----------
  async trialBalance(u: AuthUser, from: string, to: string) {
    await this.authz.assert(u.id, 'accounting.read');
    const rows = (await this.db.query(
      `select a.code, a.name, a.type,
              coalesce(sum(l.debit - l.credit) filter (where e.entry_date < $2), 0)::text as opening,
              coalesce(sum(l.debit) filter (where e.entry_date between $2 and $3), 0)::text as debit,
              coalesce(sum(l.credit) filter (where e.entry_date between $2 and $3), 0)::text as credit,
              coalesce(sum(l.debit - l.credit) filter (where e.entry_date <= $3), 0)::text as closing
         from accounts a left join journal_lines l on l.account_id=a.id left join journal_entries e on e.id=l.entry_id and e.status='posted'
        where a.company_id=$1 group by a.id having coalesce(sum(l.debit - l.credit) filter (where e.entry_date <= $3), 0) <> 0 or coalesce(sum(l.debit + l.credit) filter (where e.entry_date between $2 and $3), 0) <> 0 order by a.code`,
      [u.companyId, from, to])).rows;
    const sum = (k: string) => Math.round(rows.reduce((s: number, r: any) => s + Number(r[k]), 0) * 100) / 100;
    return { from, to, rows, totals: { debit: sum('debit').toFixed(2), credit: sum('credit').toFixed(2), openingNet: sum('opening').toFixed(2), closingNet: sum('closing').toFixed(2) } };
  }

  async ledger(u: AuthUser, accountId: string, from: string, to: string) {
    await this.authz.assert(u.id, 'accounting.read');
    const a = (await this.db.query('select * from accounts where id=$1 and company_id=$2', [accountId, u.companyId])).rows[0];
    if (!a) throw new NotFoundException({ code: 'account_not_found' });
    const opening = Number((await this.db.query(`select coalesce(sum(l.debit-l.credit),0)::text as b from journal_lines l join journal_entries e on e.id=l.entry_id where l.account_id=$1 and e.status='posted' and e.entry_date < $2`, [accountId, from])).rows[0].b);
    const rows = (await this.db.query(`select e.entry_date, e.entry_no, e.memo, l.memo as line_memo, l.debit, l.credit, l.party_type, l.party_id from journal_lines l join journal_entries e on e.id=l.entry_id where l.account_id=$1 and e.status='posted' and e.entry_date between $2 and $3 order by e.entry_date, e.entry_no, l.line_no`, [accountId, from, to])).rows;
    let run = Math.round(opening * 100); const sign = NORMAL_DEBIT.has(a.type) ? 1 : -1;
    const lines = rows.map((r: any) => { run += toCents(r.debit) - toCents(r.credit); return { ...r, debit: r.debit, credit: r.credit, balance: ((run * sign) / 100).toFixed(2) }; });
    return { account: { code: a.code, name: a.name, type: a.type }, opening: ((Math.round(opening * 100) * sign) / 100).toFixed(2), lines, closing: ((run * sign) / 100).toFixed(2) };
  }

  async profitAndLoss(u: AuthUser, from: string, to: string) {
    await this.authz.assert(u.id, 'accounting.read');
    const rows = (await this.db.query(
      `select a.code, a.name, a.type, sum(l.credit - l.debit)::text as amount from journal_lines l join journal_entries e on e.id=l.entry_id and e.status='posted' join accounts a on a.id=l.account_id
        where a.company_id=$1 and a.type in ('revenue','expense') and e.entry_date between $2 and $3 group by a.id order by a.code`, [u.companyId, from, to])).rows;
    const revenue = rows.filter((r: any) => r.type === 'revenue').map((r: any) => ({ code: r.code, name: r.name, amount: r.amount }));
    const expenses = rows.filter((r: any) => r.type === 'expense').map((r: any) => ({ code: r.code, name: r.name, amount: (-Number(r.amount)).toFixed(2) }));
    const rev = rows.filter((r: any) => r.type === 'revenue').reduce((s: number, r: any) => s + toCents(r.amount), 0), exp = rows.filter((r: any) => r.type === 'expense').reduce((s: number, r: any) => s - toCents(r.amount), 0);
    return { from, to, revenue, expenses, totalRevenue: (rev / 100).toFixed(2), totalExpenses: (exp / 100).toFixed(2), result: ((rev - exp) / 100).toFixed(2) };
  }

  async balanceSheet(u: AuthUser, asOf: string) {
    await this.authz.assert(u.id, 'accounting.read');
    const rows = (await this.db.query(
      `select a.code, a.name, a.type, sum(l.debit - l.credit)::text as net from journal_lines l join journal_entries e on e.id=l.entry_id and e.status='posted' join accounts a on a.id=l.account_id
        where a.company_id=$1 and e.entry_date <= $2 group by a.id order by a.code`, [u.companyId, asOf])).rows;
    const side = (types: string[], sign: number) => rows.filter((r: any) => types.includes(r.type)).map((r: any) => ({ code: r.code, name: r.name, amount: ((toCents(r.net) * sign) / 100).toFixed(2) }));
    const assets = side(['asset'], 1), liabilities = side(['liability'], -1), equity = side(['equity'], -1);
    const result = rows.filter((r: any) => ['revenue', 'expense'].includes(r.type)).reduce((s: number, r: any) => s - toCents(r.net), 0); // revenue - expense, not yet closed to equity
    const tot = (a: { amount: string }[]) => a.reduce((s, x) => s + toCents(x.amount), 0);
    return { asOf, assets, liabilities, equity, currentResult: (result / 100).toFixed(2), totalAssets: (tot(assets) / 100).toFixed(2), totalLiabilitiesAndEquity: ((tot(liabilities) + tot(equity) + result) / 100).toFixed(2),
      balanced: tot(assets) === tot(liabilities) + tot(equity) + result };
  }

  /** Direct-method summary: net movement of cash registers and bank accounts, grouped by where it came from. */
  async cashFlow(u: AuthUser, from: string, to: string) {
    await this.authz.assert(u.id, 'accounting.read');
    const rows = (await this.db.query(
      `select e.source_type, sum(l.debit)::text as inflow, sum(l.credit)::text as outflow, sum(l.debit - l.credit)::text as net
         from journal_lines l join journal_entries e on e.id=l.entry_id and e.status='posted'
        where e.company_id=$1 and e.entry_date between $2 and $3 and l.account_id in (select account_id from cash_registers where company_id=$1 union select account_id from bank_accounts where company_id=$1)
        group by e.source_type order by e.source_type`, [u.companyId, from, to])).rows;
    const net = rows.reduce((s: number, r: any) => s + toCents(r.net), 0);
    return { from, to, bySource: rows, netChange: (net / 100).toFixed(2) };
  }
}
