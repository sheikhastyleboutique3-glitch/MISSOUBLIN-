import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { fromCents } from '../../common/money';
import { AuditService } from '../audit/audit.service';

export interface LineIn { accountId: string; debitCents?: number; creditCents?: number; memo?: string; party?: { type: 'merchant' | 'driver' | 'supplier' | 'employee' | 'customer'; id: string } }
export interface EntryIn { companyId: string; date: string; memo: string; sourceType: string; sourceId?: string; userId: string | null; lines: LineIn[] }

/** The single door to the ledger. Everything that moves money in the books goes through here. */
@Injectable()
export class JournalService {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService) {}

  /** The account mapped to a business meaning (e.g. "merchant_payable"). Missing mappings stop the posting visibly. */
  async mapped(q: Queryable, companyId: string, key: string): Promise<string> {
    const r = (await q.query('select account_id from posting_mappings where company_id=$1 and key=$2', [companyId, key])).rows[0];
    if (!r) throw new ConflictException({ code: 'accounting_not_configured', key });
    return r.account_id;
  }

  /** Finds the month period of a date; creates it (open) if it does not exist yet; refuses closed periods. */
  async periodFor(q: Queryable, companyId: string, date: string) {
    const start = `${date.slice(0, 7)}-01`;
    let p = (await q.query('select * from accounting_periods where company_id=$1 and start_date=$2', [companyId, start])).rows[0];
    if (!p) {
      const end = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7), 0)).toISOString().slice(0, 10);
      p = (await q.query('insert into accounting_periods(company_id,start_date,end_date) values ($1,$2,$3) returning *', [companyId, start, end])).rows[0];
    }
    if (p.status !== 'open') throw new ConflictException({ code: 'period_closed', period: start });
    return p;
  }

  async createDraft(q: Queryable, e: EntryIn): Promise<string> {
    if (e.lines.length < 2) throw new BadRequestException({ code: 'entry_needs_two_lines' });
    if (e.lines.some(l => ((l.debitCents ?? 0) > 0) === ((l.creditCents ?? 0) > 0) || (l.debitCents ?? 0) < 0 || (l.creditCents ?? 0) < 0)) throw new BadRequestException({ code: 'invalid_line' }); // each line is either a debit or a credit
    const debit = e.lines.reduce((s, l) => s + (l.debitCents ?? 0), 0), credit = e.lines.reduce((s, l) => s + (l.creditCents ?? 0), 0);
    if (debit !== credit) throw new BadRequestException({ code: 'entry_not_balanced', debit: fromCents(debit), credit: fromCents(credit) });
    const p = await this.periodFor(q, e.companyId, e.date);
    const id = (await q.query(
      `insert into journal_entries(company_id,entry_date,period_id,source_type,source_id,memo,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [e.companyId, e.date, p.id, e.sourceType, e.sourceId ?? null, e.memo, e.userId])).rows[0].id as string;
    let n = 1;
    for (const l of e.lines) {
      if (!(await q.query('select 1 from accounts where id=$1 and company_id=$2', [l.accountId, e.companyId])).rowCount) throw new BadRequestException({ code: 'unknown_account' });
      await q.query('insert into journal_lines(entry_id,line_no,account_id,debit,credit,memo,party_type,party_id) values ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, n++, l.accountId, fromCents(l.debitCents ?? 0), fromCents(l.creditCents ?? 0), l.memo ?? null, l.party?.type ?? null, l.party?.id ?? null]);
    }
    return id;
  }

  async post(q: Queryable, companyId: string, entryId: string, userId: string | null): Promise<{ id: string; entryNo: string }> {
    const no = `JE-${String((await q.query(`select nextval('journal_no_seq') as n`)).rows[0].n).padStart(8, '0')}`;
    try {
      await q.query(`update journal_entries set status='posted', entry_no=$2, posted_by=$3, posted_at=now() where id=$1 and company_id=$4 and status='draft'`, [entryId, no, userId, companyId]);
    } catch (err: any) {
      const m = String(err.message);
      if (m.includes('not balanced')) throw new BadRequestException({ code: 'entry_not_balanced' });
      if (m.includes('cannot be posted to')) throw new BadRequestException({ code: 'account_not_postable' });
      if (m.includes('period')) throw new ConflictException({ code: 'period_closed' });
      if (m.includes('one_entry_per_source')) throw new ConflictException({ code: 'already_posted_for_source' });
      throw err;
    }
    const chk = (await q.query('select status from journal_entries where id=$1', [entryId])).rows[0];
    if (chk?.status !== 'posted') throw new NotFoundException({ code: 'entry_not_found' });
    return { id: entryId, entryNo: no };
  }

  /** Creates and posts in one step (used for system-generated entries). */
  async postNow(q: Queryable, e: EntryIn) {
    const id = await this.createDraft(q, e);
    const r = await this.post(q, e.companyId, id, e.userId);
    await this.audit.log(q, { companyId: e.companyId, actorId: e.userId, action: 'journal.posted', entityType: 'journal_entry', entityId: id, after: { entryNo: r.entryNo, source: e.sourceType } });
    return r;
  }

  /** Cancels a posted entry with an equal and opposite one dated today. The original is never edited or deleted. */
  async reverse(q: Queryable, companyId: string, entryId: string, userId: string, date: string, reason: string) {
    const orig = (await q.query(`select * from journal_entries where id=$1 and company_id=$2 for update`, [entryId, companyId])).rows[0];
    if (!orig || orig.status !== 'posted') throw new NotFoundException({ code: 'entry_not_found' });
    if (orig.reversed_by_entry_id || orig.reverses_entry_id) throw new ConflictException({ code: 'entry_not_reversible' });
    const lines = (await q.query('select account_id, debit, credit, memo, party_type, party_id from journal_lines where entry_id=$1 order by line_no', [entryId])).rows;
    const rev = await this.createDraft(q, { companyId, date, memo: `Reversal of ${orig.entry_no}: ${reason}`, sourceType: 'reversal', sourceId: undefined, userId,
      lines: lines.map((l: any) => ({ accountId: l.account_id, debitCents: Math.round(Number(l.credit) * 100), creditCents: Math.round(Number(l.debit) * 100), memo: l.memo ?? undefined, party: l.party_type ? { type: l.party_type, id: l.party_id } : undefined })) });
    await q.query('update journal_entries set reverses_entry_id=$2 where id=$1', [rev, entryId]);
    const posted = await this.post(q, companyId, rev, userId);
    await q.query('update journal_entries set reversed_by_entry_id=$2 where id=$1', [entryId, rev]);
    await this.audit.log(q, { companyId, actorId: userId, action: 'journal.reversed', entityType: 'journal_entry', entityId: entryId, after: { reversalNo: posted.entryNo }, reason });
    return { reversalId: rev, entryNo: posted.entryNo };
  }

  /** Ledger balance of an account, debit-positive (assets/expenses) or credit-positive (others) as `signed`. */
  async balanceCents(q: Queryable, accountId: string, asOf?: string): Promise<number> {
    const r = (await q.query(
      `select coalesce(sum(l.debit - l.credit),0)::text as b from journal_lines l join journal_entries e on e.id=l.entry_id where l.account_id=$1 and e.status='posted' and ($2::date is null or e.entry_date <= $2)`, [accountId, asOf ?? null])).rows[0].b;
    return Math.round(Number(r) * 100);
  }
}
