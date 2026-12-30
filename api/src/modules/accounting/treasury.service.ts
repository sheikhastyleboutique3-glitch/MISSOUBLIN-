import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { Cipher } from '../../common/crypto';
import { fromCents, toCents } from '../../common/money';
import { localDate } from '../../common/zoned';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';
import { JournalService } from './journal.service';

const dup = (e: any) => e.code === '23505' || String(e.message).includes('unique');

@Injectable()
export class TreasuryService {
  constructor(@Inject(DB) private readonly db: Db, @Inject('CIPHER') private readonly cipher: Cipher, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly journal: JournalService, private readonly settings: SettingsService) {}

  private today(q: Queryable, companyId: string) { return this.settings.getValue<string>(q, companyId, 'company.timezone').then(tz => localDate(new Date(), tz)); }
  private async flagLimit(q: Queryable, companyId: string) { return toCents(await this.settings.getValue<number>(q, companyId, 'treasury.difference_flag_dzd')); }

  // ---------- registers and banks ----------
  private async assetAccount(q: Queryable, companyId: string, id: string) {
    const a = (await q.query(`select * from accounts where id=$1 and company_id=$2 and type='asset' and allow_posting and active`, [id, companyId])).rows[0];
    if (!a) throw new BadRequestException({ code: 'account_must_be_postable_asset' });
  }
  async createRegister(u: AuthUser, d: { name: string; accountId: string; branchId?: string }) {
    await this.authz.assert(u.id, 'treasury.manage');
    return this.db.tx(async q => {
      await this.assetAccount(q, u.companyId, d.accountId);
      if ((await q.query('select 1 from cash_registers where account_id=$1 union select 1 from bank_accounts where account_id=$1', [d.accountId])).rowCount) throw new ConflictException({ code: 'account_already_used' }); // one ledger account per till or bank, so balances stay unambiguous
      try { return (await q.query('insert into cash_registers(company_id,branch_id,name,account_id) values ($1,$2,$3,$4) returning *', [u.companyId, d.branchId ?? null, d.name, d.accountId])).rows[0]; }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_register' }); throw e; }
    });
  }
  async listRegisters(u: AuthUser) {
    const s = await this.authz.assertAny(u.id, 'treasury.read');
    const rows = (await this.db.query(`select * from cash_registers where company_id=$1 and ($2::boolean or branch_id = any($3::uuid[])) order by name`, [u.companyId, s.company, s.branchIds])).rows;
    for (const r of rows) r.balance = fromCents(await this.journal.balanceCents(this.db, r.account_id));
    return rows;
  }
  /** Bank accounts with the account number masked to its last 4 characters. */
  async listBanks(u: AuthUser) {
    await this.authz.assertAny(u.id, 'treasury.read');
    const rows = (await this.db.query('select id, name, account_id, account_number_enc from bank_accounts where company_id=$1 order by name', [u.companyId])).rows;
    return Promise.all(rows.map(async (r: any) => {
      const n = r.account_number_enc ? this.cipher.decrypt(r.account_number_enc) : null;
      return { id: r.id, name: r.name, account_id: r.account_id, account_number: n ? `••••${n.slice(-4)}` : null, balance: fromCents(await this.journal.balanceCents(this.db, r.account_id)) };
    }));
  }

  async createBank(u: AuthUser, d: { name: string; accountId: string; accountNumber?: string }) {
    await this.authz.assert(u.id, 'treasury.manage');
    return this.db.tx(async q => {
      await this.assetAccount(q, u.companyId, d.accountId);
      if ((await q.query('select 1 from cash_registers where account_id=$1 union select 1 from bank_accounts where account_id=$1', [d.accountId])).rowCount) throw new ConflictException({ code: 'account_already_used' });
      try { const b = (await q.query('insert into bank_accounts(company_id,name,account_number_enc,account_id) values ($1,$2,$3,$4) returning id, name, account_id', [u.companyId, d.name, d.accountNumber ? this.cipher.encrypt(d.accountNumber) : null, d.accountId])).rows[0]; return b; }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'duplicate_register' }); throw e; }
    });
  }

  /**
   * Checks that money can leave `accountId` by `method`: a till needs an open session and enough cash; a bank account just has to exist.
   * Returns the session to record the cash movement in (or null for bank).
   */
  async resolvePaymentSource(q: Queryable, companyId: string, accountId: string, method: 'cash' | 'bank', cents: number): Promise<string | null> {
    const reg = (await q.query('select id from cash_registers where account_id=$1 and company_id=$2 and active', [accountId, companyId])).rows[0];
    const bank = (await q.query('select id from bank_accounts where account_id=$1 and company_id=$2 and active', [accountId, companyId])).rows[0];
    if ((method === 'cash' && !reg) || (method === 'bank' && !bank)) throw new BadRequestException({ code: 'wrong_payment_source' });
    if (!reg) return null;
    const sessionId = (await q.query(`select id from cash_sessions where register_id=$1 and status='open' for update`, [reg.id])).rows[0]?.id ?? null;
    if (!sessionId) throw new ConflictException({ code: 'no_open_session' });
    if ((await this.journal.balanceCents(q, accountId)) < cents) throw new ConflictException({ code: 'insufficient_cash' });
    return sessionId;
  }
  async recordCashPayment(q: Queryable, sessionId: string | null, cents: number, reason: string, entryId: string, userId: string) {
    if (sessionId) await q.query(`insert into cash_movements(session_id,kind,amount,reason,entry_id,created_by) values ($1,'payment',$2,$3,$4,$5)`, [sessionId, fromCents(cents), reason, entryId, userId]);
  }

  // ---------- cash sessions ----------
  private async register(q: Queryable, u: AuthUser, id: string, perm: string) {
    const r = (await q.query('select * from cash_registers where id=$1 and company_id=$2 and active', [id, u.companyId])).rows[0];
    if (!r) throw new NotFoundException({ code: 'register_not_found' });
    await this.authz.assert(u.id, perm, { branchId: r.branch_id }, q);
    return r;
  }

  async openSession(u: AuthUser, registerId: string) {
    return this.db.tx(async q => {
      const r = await this.register(q, u, registerId, 'treasury.cash');
      const opening = await this.journal.balanceCents(q, r.account_id); // the till starts with exactly what the books say it holds
      try { return (await q.query('insert into cash_sessions(register_id,opened_by,opening_float) values ($1,$2,$3) returning *', [registerId, u.id, fromCents(opening)])).rows[0]; }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'session_already_open' }); throw e; }
    });
  }

  private async openSessionOf(q: Queryable, u: AuthUser, sessionId: string, lock = true) {
    const s = (await q.query(`select s.*, r.company_id, r.account_id, r.branch_id from cash_sessions s join cash_registers r on r.id=s.register_id where s.id=$1 ${lock ? 'for update of s' : ''}`, [sessionId])).rows[0];
    if (!s || s.company_id !== u.companyId) throw new NotFoundException({ code: 'session_not_found' });
    await this.authz.assert(u.id, 'treasury.cash', { branchId: s.branch_id }, q);
    return s;
  }

  /** Money in or out of the till against another ledger account, always with a reason and a posted entry. */
  async movement(u: AuthUser, sessionId: string, d: { kind: 'receipt' | 'payment'; amount: number; reason: string; counterAccountId: string }) {
    return this.db.tx(async q => {
      const s = await this.openSessionOf(q, u, sessionId);
      if (s.status !== 'open') throw new ConflictException({ code: 'session_not_open' });
      if (!(await q.query(`select 1 from accounts where id=$1 and company_id=$2 and allow_posting and active`, [d.counterAccountId, u.companyId])).rowCount) throw new BadRequestException({ code: 'account_not_postable' });
      const cents = toCents(d.amount);
      if (d.kind === 'payment' && (await this.journal.balanceCents(q, s.account_id)) < cents) throw new ConflictException({ code: 'insufficient_cash' });
      const today = await this.today(q, u.companyId);
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: today, memo: `Cash ${d.kind}: ${d.reason}`, sourceType: 'cash_movement', userId: u.id,
        lines: d.kind === 'receipt' ? [{ accountId: s.account_id, debitCents: cents }, { accountId: d.counterAccountId, creditCents: cents }] : [{ accountId: d.counterAccountId, debitCents: cents }, { accountId: s.account_id, creditCents: cents }] });
      return (await q.query('insert into cash_movements(session_id,kind,amount,reason,counter_account_id,entry_id,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning *', [sessionId, d.kind, fromCents(cents), d.reason, d.counterAccountId, e.id, u.id])).rows[0];
    });
  }

  async closeSession(u: AuthUser, sessionId: string, counted: number) {
    return this.db.tx(async q => {
      const s = await this.openSessionOf(q, u, sessionId);
      if (s.status !== 'open') throw new ConflictException({ code: 'session_not_open' });
      const expected = await this.journal.balanceCents(q, s.account_id), diff = toCents(counted) - expected;
      await q.query(`update cash_sessions set status=$2, closed_by=$3, closed_at=now(), counted_amount=$4, expected_amount=$5, difference=$6 where id=$1`, [sessionId, diff === 0 ? 'reviewed' : 'pending_review', u.id, fromCents(toCents(counted)), fromCents(expected), fromCents(diff)]);
      const flagged = Math.abs(diff) >= (await this.flagLimit(q, u.companyId)) && diff !== 0;
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: flagged ? 'cash.difference.flagged' : 'cash.session.closed', entityType: 'cash_session', entityId: sessionId, after: { expected: fromCents(expected), counted: fromCents(toCents(counted)), difference: fromCents(diff) } });
      return { id: sessionId, expected: fromCents(expected), counted: fromCents(toCents(counted)), difference: fromCents(diff), status: diff === 0 ? 'reviewed' : 'pending_review', flagged };
    });
  }

  /** A different person explains the difference; only then is it booked to the over/short account. */
  async reviewDifference(u: AuthUser, sessionId: string, note: string) {
    await this.authz.assert(u.id, 'treasury.review');
    if (!note || note.trim().length < 5) throw new BadRequestException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const s = (await q.query(`select s.*, r.company_id, r.account_id from cash_sessions s join cash_registers r on r.id=s.register_id where s.id=$1 for update of s`, [sessionId])).rows[0];
      if (!s || s.company_id !== u.companyId) throw new NotFoundException({ code: 'session_not_found' });
      if (s.status !== 'pending_review') throw new ConflictException({ code: 'session_not_pending_review' });
      if (s.closed_by === u.id || s.opened_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      const diff = toCents(s.difference);
      const over = await this.journal.mapped(q, u.companyId, 'cash_over_short');
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: await this.today(q, u.companyId), memo: `Cash difference, reviewed: ${note}`, sourceType: 'cash_difference', sourceId: undefined, userId: u.id,
        lines: diff < 0 ? [{ accountId: over, debitCents: -diff }, { accountId: s.account_id, creditCents: -diff }] : [{ accountId: s.account_id, debitCents: diff }, { accountId: over, creditCents: diff }] });
      await q.query(`update cash_sessions set status='reviewed', review_note=$2, reviewed_by=$3, reviewed_at=now(), difference_entry_id=$4 where id=$1`, [sessionId, note, u.id, e.id]);
      return { id: sessionId, status: 'reviewed', entryNo: e.entryNo };
    });
  }

  async sessions(u: AuthUser, status?: string) {
    await this.authz.assertAny(u.id, 'treasury.read');
    return (await this.db.query(`select s.id, r.name as register, s.status, s.opening_float::text, s.expected_amount::text, s.counted_amount::text, s.difference::text, s.opened_by, s.closed_by, s.opened_at, s.closed_at from cash_sessions s join cash_registers r on r.id=s.register_id where r.company_id=$1 and ($2::text is null or s.status=$2) order by s.opened_at desc ${pageSql(200)}`, [u.companyId, status ?? null])).rows;
  }

  // ---------- COD handover from a driver ----------
  async handover(u: AuthUser, d: { driverId: string; registerId: string; receivedAmount: number }) {
    return this.db.tx(async q => {
      const reg = await this.register(q, u, d.registerId, 'treasury.handover');
      const sess = (await q.query(`select id from cash_sessions where register_id=$1 and status='open' for update`, [d.registerId])).rows[0];
      if (!sess) throw new ConflictException({ code: 'no_open_session' });
      if (!(await q.query('select 1 from drivers where user_id=$1 and company_id=$2', [d.driverId, u.companyId])).rowCount) throw new NotFoundException({ code: 'driver_not_found' });
      const cols = (await q.query(`select id, amount from cod_collections where driver_id=$1 and settled_at is null for update`, [d.driverId])).rows;
      if (!cols.length) throw new ConflictException({ code: 'nothing_to_hand_over' });
      const expected = cols.reduce((s: number, c: any) => s + toCents(c.amount), 0), received = toCents(d.receivedAmount), diff = received - expected;
      const driverCash = await this.journal.mapped(q, u.companyId, 'cash_with_drivers');
      const lines = [{ accountId: reg.account_id, debitCents: received, memo: 'Cash received from driver' }, { accountId: driverCash, creditCents: expected, memo: 'Driver cash settled' }] as any[];
      if (diff !== 0) { const over = await this.journal.mapped(q, u.companyId, 'cash_over_short'); lines.push(diff < 0 ? { accountId: over, debitCents: -diff, memo: 'Shortfall at handover' } : { accountId: over, creditCents: diff, memo: 'Surplus at handover' }); }
      const h = (await q.query(`insert into cod_handovers(company_id,driver_id,register_id,expected_amount,received_amount,difference,received_by) values ($1,$2,$3,$4,$5,$6,$7) returning *`, [u.companyId, d.driverId, d.registerId, fromCents(expected), fromCents(received), fromCents(diff), u.id])).rows[0];
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: await this.today(q, u.companyId), memo: `Driver cash handover (${cols.length} deliveries)`, sourceType: 'cod_handover', sourceId: h.id, userId: u.id, lines });
      await q.query('update cod_handovers set entry_id=$2 where id=$1', [h.id, e.id]);
      await q.query(`update cod_collections set settled_at=now(), settled_by=$2, handover_id=$3 where driver_id=$1 and settled_at is null`, [d.driverId, u.id, h.id]);
      await q.query(`insert into cash_movements(session_id,kind,amount,reason,entry_id,created_by) values ($1,'handover_in',$2,$3,$4,$5)`, [sess.id, fromCents(received), `Driver handover ${h.id}`, e.id, u.id]);
      const flagged = diff !== 0 && Math.abs(diff) >= (await this.flagLimit(q, u.companyId));
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: flagged ? 'cash.difference.flagged' : 'cash.handover', entityType: 'cod_handover', entityId: h.id, after: { expected: fromCents(expected), received: fromCents(received), difference: fromCents(diff) } });
      return { id: h.id, expected: fromCents(expected), received: fromCents(received), difference: fromCents(diff), deliveries: cols.length, flagged, entryNo: e.entryNo };
    });
  }

  /** Cash still held by drivers, per driver. */
  async driverCash(u: AuthUser) {
    await this.authz.assertAny(u.id, 'treasury.read');
    return (await this.db.query(`select c.driver_id, us.full_name, count(*)::int as deliveries, sum(c.amount)::text as amount, min(c.collected_at) as oldest from cod_collections c join users us on us.id=c.driver_id join drivers d on d.user_id=c.driver_id where d.company_id=$1 and c.settled_at is null group by c.driver_id, us.full_name order by min(c.collected_at)`, [u.companyId])).rows;
  }

  // ---------- bank ----------
  private async bank(q: Queryable, u: AuthUser, id: string, perm = 'treasury.bank') {
    await this.authz.assert(u.id, perm, {}, q);
    const b = (await q.query('select * from bank_accounts where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!b) throw new NotFoundException({ code: 'bank_not_found' });
    return b;
  }
  async importTransactions(u: AuthUser, bankId: string, rows: { date: string; amount: number; description: string; reference?: string }[]) {
    return this.db.tx(async q => {
      await this.bank(q, u, bankId);
      let added = 0, skipped = 0;
      for (const r of rows) {
        const x = await q.query(`insert into bank_transactions(bank_account_id,tx_date,amount,description,reference) values ($1,$2,$3,$4,$5) on conflict do nothing returning id`, [bankId, r.date, fromCents(toCents(r.amount)), r.description, r.reference ?? '']);
        x.rowCount ? added++ : skipped++;
      }
      return { added, skipped };
    });
  }
  /** Matches a statement line to the ledger line it corresponds to (same bank account, same amount and direction, not matched before). */
  async match(u: AuthUser, txId: string, lineId: string) {
    return this.db.tx(async q => {
      const t = (await q.query(`select t.*, b.account_id, b.company_id from bank_transactions t join bank_accounts b on b.id=t.bank_account_id where t.id=$1 for update of t`, [txId])).rows[0];
      if (!t || t.company_id !== u.companyId) throw new NotFoundException({ code: 'bank_transaction_not_found' });
      await this.authz.assert(u.id, 'treasury.bank', {}, q);
      if (t.status === 'matched') throw new ConflictException({ code: 'already_matched' });
      const l = (await q.query(`select l.* from journal_lines l join journal_entries e on e.id=l.entry_id where l.id=$1 and e.status='posted' and l.account_id=$2`, [lineId, t.account_id])).rows[0];
      if (!l) throw new NotFoundException({ code: 'ledger_line_not_found' });
      const signed = toCents(l.debit) - toCents(l.credit);
      if (signed !== toCents(t.amount)) throw new ConflictException({ code: 'amount_mismatch' });
      try { await q.query(`update bank_transactions set status='matched', matched_line_id=$2, matched_by=$3, matched_at=now() where id=$1`, [txId, lineId, u.id]); }
      catch (e) { if (dup(e)) throw new ConflictException({ code: 'ledger_line_already_matched' }); throw e; }
      return { id: txId, status: 'matched' };
    });
  }
  /** Only unambiguous pairs are matched automatically: exactly one statement line and one ledger line with that signed amount. */
  async autoMatch(u: AuthUser, bankId: string) {
    return this.db.tx(async q => {
      const b = await this.bank(q, u, bankId);
      const txs = (await q.query(`select id, amount from bank_transactions where bank_account_id=$1 and status='unmatched'`, [bankId])).rows;
      const lines = (await q.query(`select l.id, (l.debit - l.credit) as signed from journal_lines l join journal_entries e on e.id=l.entry_id where e.status='posted' and l.account_id=$1 and not exists (select 1 from bank_transactions t where t.matched_line_id=l.id)`, [b.account_id])).rows;
      const count = (arr: any[], k: string, v: number) => arr.filter(x => toCents(x[k]) === v);
      let matched = 0;
      for (const t of txs) {
        const v = toCents(t.amount); const ts = count(txs, 'amount', v), ls = count(lines, 'signed', v);
        if (ts.length === 1 && ls.length === 1) { await q.query(`update bank_transactions set status='matched', matched_line_id=$2, matched_by=$3, matched_at=now() where id=$1`, [t.id, ls[0].id, u.id]); matched++; }
      }
      return { matched, left: txs.length - matched };
    });
  }
  async reconciliation(u: AuthUser, bankId: string) {
    const b = await this.bank(this.db, u, bankId, 'treasury.read');
    const unmatchedStatement = (await this.db.query(`select id, tx_date, amount::text, description, reference from bank_transactions where bank_account_id=$1 and status='unmatched' order by tx_date`, [bankId])).rows;
    const unmatchedLedger = (await this.db.query(`select l.id, e.entry_date, (l.debit - l.credit)::text as amount, e.entry_no, e.memo from journal_lines l join journal_entries e on e.id=l.entry_id where e.status='posted' and l.account_id=$1 and not exists (select 1 from bank_transactions t where t.matched_line_id=l.id) order by e.entry_date`, [b.account_id])).rows;
    const stmt = (await this.db.query(`select coalesce(sum(amount),0)::text as s from bank_transactions where bank_account_id=$1`, [bankId])).rows[0].s;
    const ledger = await this.journal.balanceCents(this.db, b.account_id);
    const sum = (a: any[]) => a.reduce((s, x) => s + toCents(x.amount), 0);
    return { ledgerBalance: fromCents(ledger), statementTotal: fromCents(toCents(stmt)), unmatchedStatement, unmatchedLedger,
      explained: ledger - toCents(stmt) === sum(unmatchedLedger) - sum(unmatchedStatement), notes: 'The statement total counts imported transactions only (no opening balance is assumed).' };
  }
}
