import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { SuppliersService } from './modules/procurement/suppliers.service';
import { PurchasingService } from './modules/procurement/purchasing.service';
import { ReceivingService } from './modules/procurement/receiving.service';
import { SupplierInvoicesService } from './modules/procurement/supplier-invoices.service';
import { ProcurementReportsService } from './modules/procurement/procurement-reports.service';
import * as D from './api.dto';

const asOf = (v?: string) => v ?? new Date().toISOString().slice(0, 10);

@Controller('v1/admin/procurement')
@UserTypes('staff')
export class AdminProcurementController {
  constructor(private sup: SuppliersService, private pur: PurchasingService, private rec: ReceivingService, private inv: SupplierInvoicesService, private rep: ProcurementReportsService) {}

  @Post('suppliers') supCreate(@CurrentUser() u: AuthUser, @Body() b: D.SupplierDto) { return this.sup.create(u, b); }
  @Get('suppliers') supList(@CurrentUser() u: AuthUser, @Query('status') s?: string) { return this.sup.list(u, s); }
  @Get('suppliers/:id') supGet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.sup.get(u, id); }
  @Post('suppliers/:id/decision') @HttpCode(200) supDecide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.SupplierDecisionDto) { return this.sup.decide(u, id, b.decision, b.reason); }
  @Post('suppliers/:id/documents') supDoc(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.SupplierDocumentDto) { return this.sup.addDocument(u, id, b); }

  @Post('requests') prCreate(@CurrentUser() u: AuthUser, @Body() b: D.PurchaseRequestDto) { return this.pur.createPr(u, b); }
  @Get('requests') prList(@CurrentUser() u: AuthUser, @Query('status') s?: string) { return this.pur.listPr(u, s); }
  @Get('requests/:id') prGet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.pur.getPr(u, id); }
  @Post('requests/:id/submit') @HttpCode(200) prSubmit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.pur.submitPr(u, id); }
  @Post('requests/:id/cancel') @HttpCode(200) prCancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.pur.cancelPr(u, id); }

  @Post('orders') poCreate(@CurrentUser() u: AuthUser, @Body() b: D.PurchaseOrderDto) { return this.pur.createPo(u, b); }
  @Get('orders') poList(@CurrentUser() u: AuthUser, @Query('status') s?: string) { return this.pur.listPo(u, s); }
  @Get('orders/:id') poGet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.pur.getPo(u, id); }
  @Post('orders/:id/issue') @HttpCode(200) poIssue(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.pur.issuePo(u, id); }
  @Post('orders/:id/cancel') @HttpCode(200) poCancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.pur.cancelPo(u, id, b.reason); }

  @Post('receipts') recCreate(@CurrentUser() u: AuthUser, @Body() b: D.GoodsReceiptDto) { return this.rec.receive(u, b); }
  @Get('receipts') recList(@CurrentUser() u: AuthUser, @Query('poId') po?: string) { return this.rec.list(u, po); }

  @Post('invoices') invRecord(@CurrentUser() u: AuthUser, @Body() b: D.SupplierInvoiceDto) { return this.inv.record(u, b); }
  @Get('invoices') invList(@CurrentUser() u: AuthUser, @Query('status') s?: string, @Query('supplierId') sup?: string) { return this.inv.list(u, s, sup); }
  @Get('invoices/:id') invGet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.inv.get(u, id); }
  @Post('invoices/:id/exception') @HttpCode(200) invException(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.inv.requestException(u, id, b.reason); }
  @Post('invoices/:id/submit') @HttpCode(200) invSubmit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.inv.submit(u, id); }
  @Post('invoices/:id/void') @HttpCode(200) invVoid(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.inv.voidInvoice(u, id, b.reason); }
  @Post('invoices/:id/pay') @HttpCode(200) invPay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.SettlementPayDto) { return this.inv.pay(u, id, b); }

  @Get('reports/ap-aging') aging(@CurrentUser() u: AuthUser, @Query('asOf') d?: string) { return this.rep.apAging(u, asOf(d)); }
  @Get('reports/supplier-balances') balances(@CurrentUser() u: AuthUser) { return this.rep.balances(u); }
  @Get('reports/supplier-performance') perf(@CurrentUser() u: AuthUser) { return this.rep.performance(u); }
}
