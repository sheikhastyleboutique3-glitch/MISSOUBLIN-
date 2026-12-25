import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { toCsv } from './common/csv';
import { AuthUser } from './modules/identity/auth.service';
import { AccountingService } from './modules/accounting/accounting.service';
import { FinanceOutboxService } from './modules/accounting/finance-outbox.service';
import { TreasuryService } from './modules/accounting/treasury.service';
import { RefundPayoutService } from './modules/accounting/refund-payout.service';
import * as D from './api.dto';

const range = (from?: string, to?: string) => [from ?? `${new Date().getUTCFullYear()}-01-01`, to ?? new Date().toISOString().slice(0, 10)] as const;

@Controller('v1/admin/finance')
@UserTypes('staff')
export class AdminFinanceController {
  constructor(private acc: AccountingService, private outbox: FinanceOutboxService, private treasury: TreasuryService, private refunds: RefundPayoutService) {}

  @Post('accounts') account(@CurrentUser() u: AuthUser, @Body() b: D.AccountDto) { return this.acc.createAccount(u, b); }
  @Get('accounts/postable') postable(@CurrentUser() u: AuthUser) { return this.acc.postableAccounts(u); }
  @Get('accounts') accounts(@CurrentUser() u: AuthUser) { return this.acc.listAccounts(u); }
  @Patch('accounts/:id/active') active(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ActiveDto) { return this.acc.setActive(u, id, b.active); }
  @Get('mappings') mappings(@CurrentUser() u: AuthUser) { return this.acc.mappings(u); }
  @Put('mappings/:key') mapping(@CurrentUser() u: AuthUser, @Param('key') key: string, @Body() b: D.MappingDto) { return this.acc.setMapping(u, key, b.accountId); }
  @Get('periods') periods(@CurrentUser() u: AuthUser) { return this.acc.periods(u); }
  @Post('periods/:start/close') @HttpCode(200) close(@CurrentUser() u: AuthUser, @Param('start') start: string) { return this.acc.closePeriod(u, start); }

  @Post('entries') entry(@CurrentUser() u: AuthUser, @Body() b: D.EntryDto) { return this.acc.createEntry(u, b); }
  @Get('entries') entries(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('to') to?: string, @Query('status') status?: string, @Query('sourceType') sourceType?: string) { return this.acc.listEntries(u, { from, to, status, sourceType }); }
  @Get('entries/:id') getEntry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.acc.getEntry(u, id); }
  @Post('entries/:id/post') @HttpCode(200) post(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.acc.postEntry(u, id); }
  @Delete('entries/:id') del(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.acc.deleteDraft(u, id); }
  @Post('entries/:id/reverse') @HttpCode(200) reverse(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReverseDto) { return this.acc.reverseEntry(u, id, b.date, b.reason); }

  @Get('reports/trial-balance') tb(@CurrentUser() u: AuthUser, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.acc.trialBalance(u, a, b); }
  @Get('reports/trial-balance.csv') @Header('Content-Type', 'text/csv; charset=utf-8')
  async tbCsv(@CurrentUser() u: AuthUser, @Query('from') f?: string, @Query('to') t?: string) {
    const [a, b] = range(f, t); const r = await this.acc.trialBalance(u, a, b);
    return toCsv([['code', 'name', 'type', 'opening', 'debit', 'credit', 'closing'], ...r.rows.map((x: any) => [x.code, x.name, x.type, x.opening, x.debit, x.credit, x.closing])]);
  }
  @Get('reports/ledger/:accountId') ledger(@CurrentUser() u: AuthUser, @Param('accountId', ParseUUIDPipe) id: string, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.acc.ledger(u, id, a, b); }
  @Get('reports/profit-loss') pl(@CurrentUser() u: AuthUser, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.acc.profitAndLoss(u, a, b); }
  @Get('reports/balance-sheet') bs(@CurrentUser() u: AuthUser, @Query('asOf') asOf?: string) { return this.acc.balanceSheet(u, asOf ?? new Date().toISOString().slice(0, 10)); }
  @Get('reports/cash-flow') cf(@CurrentUser() u: AuthUser, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.acc.cashFlow(u, a, b); }

  @Post('outbox/process') @HttpCode(200) process(@CurrentUser() u: AuthUser) { return this.outbox.process(u); }
  @Get('outbox') outboxList(@CurrentUser() u: AuthUser, @Query('status') status?: string) { return this.outbox.list(u, status); }

  @Post('registers') register(@CurrentUser() u: AuthUser, @Body() b: D.RegisterDto2) { return this.treasury.createRegister(u, b); }
  @Get('registers') registers(@CurrentUser() u: AuthUser) { return this.treasury.listRegisters(u); }
  @Post('registers/:id/sessions') open(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.treasury.openSession(u, id); }
  @Get('sessions') sessions(@CurrentUser() u: AuthUser, @Query('status') status?: string) { return this.treasury.sessions(u, status); }
  @Post('sessions/:id/movements') movement(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.MovementDto) { return this.treasury.movement(u, id, b); }
  @Post('sessions/:id/close') @HttpCode(200) closeSession(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CloseSessionDto) { return this.treasury.closeSession(u, id, b.counted); }
  @Post('sessions/:id/review') @HttpCode(200) review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReviewDto2) { return this.treasury.reviewDifference(u, id, b.note); }
  @Post('handovers') handover(@CurrentUser() u: AuthUser, @Body() b: D.HandoverDto) { return this.treasury.handover(u, b); }
  @Get('driver-cash') driverCash(@CurrentUser() u: AuthUser) { return this.treasury.driverCash(u); }

  @Get('banks') banks(@CurrentUser() u: AuthUser) { return this.treasury.listBanks(u); }
  @Post('banks') bank(@CurrentUser() u: AuthUser, @Body() b: D.BankDto) { return this.treasury.createBank(u, b); }
  @Post('banks/:id/transactions') importTx(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.BankImportDto) { return this.treasury.importTransactions(u, id, b.rows); }
  @Post('bank-transactions/:id/match') @HttpCode(200) match(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.MatchDto) { return this.treasury.match(u, id, b.lineId); }
  @Post('banks/:id/auto-match') @HttpCode(200) autoMatch(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.treasury.autoMatch(u, id); }
  @Get('banks/:id/reconciliation') recon(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.treasury.reconciliation(u, id); }

  @Get('refunds/pending') pendingRefunds(@CurrentUser() u: AuthUser) { return this.refunds.pending(u); }
  @Post('refunds/:id/pay') @HttpCode(200) payRefund(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.RefundPayDto) { return this.refunds.pay(u, id, b); }
}
