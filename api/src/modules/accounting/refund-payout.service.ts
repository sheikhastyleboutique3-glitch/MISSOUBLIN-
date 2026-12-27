import { approvalParticipants } from '../approvals/approvals.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { fromCents, toCents } from '../../common/money';
import { localDate } from '../../common/zoned';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { JournalService } from './journal.service';
import { TreasuryService } from './treasury.service';

/** Pays out a refund that support and an approver already decided (Phase 4). Money leaves a till or a bank account, with an entry. */
@Injectable()
export class RefundPayoutService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly journal: JournalService,
    private readonly settings: SettingsService, private readonly notifications: NotificationsService, private readonly treasury: TreasuryService) {}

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
      // Whoever asked for or approved the refund does not also pay it out.
      if ((await approvalParticipants(q, u.companyId, ['refund'], 'refundId', refundId)).includes(u.id)) throw new ForbiddenException({ code: 'separation_of_duties' });
      const sessionId = await this.treasury.resolvePaymentSource(q, u.companyId, d.sourceAccountId, d.method, toCents(r.amount));
      const cents = toCents(r.amount);
      const debit = d.borneBy === 'merchant' ? await this.journal.mapped(q, u.companyId, 'merchant_payable') : await this.journal.mapped(q, u.companyId, 'refund_expense');
      const e = await this.journal.postNow(q, { companyId: u.companyId, date: localDate(new Date(), await this.settings.getValue<string>(q, u.companyId, 'company.timezone')), memo: `Refund ${r.order_no} (${d.borneBy} bears it)`, sourceType: 'refund_payout', sourceId: refundId, userId: u.id,
        lines: [{ accountId: debit, debitCents: cents, memo: `Refund to customer, ${r.order_no}`, party: d.borneBy === 'merchant' ? { type: 'merchant', id: r.merchant_id } : undefined }, { accountId: d.sourceAccountId, creditCents: cents }] });
      await q.query('insert into refund_payouts(company_id,refund_request_id,amount,borne_by,method,source_account_id,reference,entry_id,paid_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [u.companyId, refundId, fromCents(cents), d.borneBy, d.method, d.sourceAccountId, d.reference ?? null, e.id, u.id]);
      await this.treasury.recordCashPayment(q, sessionId, cents, `Refund ${r.order_no}`, e.id, u.id);
      await this.notifications.notify(q, r.customer_id, 'refund_paid', { amount: fromCents(cents), order: r.order_no });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'refund.paid', entityType: 'refund_request', entityId: refundId, after: { amount: fromCents(cents), borneBy: d.borneBy, entryNo: e.entryNo } });
      return { refundId, entryNo: e.entryNo, amount: fromCents(cents) };
    });
  }
}
