import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { localDate } from '../../common/zoned';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { JournalService } from './journal.service';

/** Pays out a refund that support and an approver already decided (Phase 4). Money leaves a till or a bank account, with an entry. */
@Injectable()
export class RefundPayoutService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly journal: JournalService,
    private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  async pending(u: AuthUser) {
    await this.authz.assert(u.id, 'refunds.pay');
    return (await this.db.query(
      `select r.id, r.amount::text, r.reason, o.order_no, o.merchant_id, t.ticket_no from refund_requests r join orders o on o.id=r.order_id join tickets t on t.id=r.ticket_id
        where r.company_id=$1 and r.status='approved' and not exists (select 1 from refund_payouts p where p.refund_request_id=r.id) order by r.created_at`, [u.companyId])).rows;
  }

  async pay(u: AuthUser, refundId: string, d: { borneBy: 'company' | 'merchant'; method: 'cash' | 'bank'; sourceAccountId: string; reference?: string }) {
    await this.authz.assert(u.id, 'refunds.pay');
    return this.db.tx(async q => {
      const r = (await q.query(`select r.*, o.merchant_id, o.customer_id, o.order_no from refund_requests r join orders o on o.id=r.order_id where r.id=$1 and r.company_id=$2 for update of r`, [refundId, u.companyId])).rows[0];
      if (!r) throw new NotFoundException({ code: 'refund_not_found' });
      if (r.status !== 'approved') throw new ConflictException({ code: 'refund_not_approved' });
      if ((await q.query('select 1 from refund_payouts where refund_request_id=$1', [refundId])).rowCount) throw new ConflictException({ code: 'refund_already_paid' });
      // the source must be a till (with an open session) or a bank account
      const reg = (await q.query('select id from cash_registers where account_id=$1 and company_id=$2', [d.sourceAccountId, u.companyId])).rows[0];
      const bank = (await q.query('select id from bank_accounts where account_id=$1 and company_id=$2', [d.sourceAccountId, u.companyId])).rows[0];
      if ((d.method === 'cash' && !reg) || (d.method === 'bank' && !bank)) throw new BadRequestException({ code: 'wrong_payment_source' });
      let sessionId: string | null = null;
      if (reg) {
        sessionId = (await q.query(`select id from cash_sessions where register_id=$1 and status='open' for update`, [reg.id])).rows[0]?.id ?? null;
        if (!sessionId) throw new ConflictException({ code: 'no_open_session' });
        if ((await this.journal.balanceCents(q, d.sourceAccountId)) < toCents(r.amount)) throw new ConflictException({ code: 'insufficient_cash' });
      }
      const cents = toCents(r.amount);
      const debit = d.borneBy === 'merchant' ? await this.journal.mapped(q, u.companyId, 'merchant_payable') : await this.journal.mapped(q, u.companyId, 'refund_expense');
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: localDate(new Date(), await this.settings.getValue<string>(q, u.companyId, 'company.timezone')), memo: `Refund ${r.order_no} (${d.borneBy} bears it)`, sourceType: 'refund_payout', sourceId: refundId, userId: u.id,
        lines: [{ accountId: debit, debitCents: cents, memo: `Refund to customer, ${r.order_no}`, party: d.borneBy === 'merchant' ? { type: 'merchant', id: r.merchant_id } : undefined }, { accountId: d.sourceAccountId, creditCents: cents }] });
      await q.query('insert into refund_payouts(company_id,refund_request_id,amount,borne_by,method,source_account_id,reference,entry_id,paid_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [u.companyId, refundId, fromCents(cents), d.borneBy, d.method, d.sourceAccountId, d.reference ?? null, e.id, u.id]);
      if (sessionId) await q.query(`insert into cash_movements(session_id,kind,amount,reason,entry_id,created_by) values ($1,'payment',$2,$3,$4,$5)`, [sessionId, fromCents(cents), `Refund ${r.order_no}`, e.id, u.id]);
      await this.notifications.notify(q, r.customer_id, 'refund_paid', { amount: fromCents(cents), order: r.order_no });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'refund.paid', entityType: 'refund_request', entityId: refundId, after: { amount: fromCents(cents), borneBy: d.borneBy, entryNo: e.entryNo } });
      return { refundId, entryNo: e.entryNo, amount: fromCents(cents) };
    });
  }
}
