import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { PayrollSetupService } from './modules/payroll/payroll-setup.service';
import { PayrollRunsService } from './modules/payroll/payroll-runs.service';
import * as D from './api.dto';

@Controller('v1/admin/payroll')
@UserTypes('staff')
export class AdminPayrollController {
  constructor(private setup: PayrollSetupService, private runs: PayrollRunsService) {}

  @Post('rule-sets') ruleSet(@CurrentUser() u: AuthUser, @Body() b: D.RuleSetDto) { return this.setup.createRuleSet(u, b); }
  @Get('rule-sets') ruleSets(@CurrentUser() u: AuthUser) { return this.setup.listRuleSets(u); }
  @Post('rule-sets/:id/rules') rule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.RuleDto) { return this.setup.addRule(u, id, b); }
  @Post('rule-sets/:id/submit') @HttpCode(200) submitSet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.setup.submitRuleSet(u, id); }
  @Post('rule-sets/:id/retire') @HttpCode(200) retire(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.setup.retireRuleSet(u, id, b.reason); }

  @Post('adjustments') adjustment(@CurrentUser() u: AuthUser, @Body() b: D.PayrollAdjustmentDto) { return this.setup.requestAdjustment(u, b); }
  @Get('adjustments') adjustments(@CurrentUser() u: AuthUser, @Query('period') p: string) { return this.setup.listAdjustments(u, p); }
  @Post('advances') advance(@CurrentUser() u: AuthUser, @Body() b: D.AdvanceDto2) { return this.setup.requestAdvance(u, b); }
  @Get('advances') advances(@CurrentUser() u: AuthUser, @Query('employeeId') e?: string) { return this.setup.listAdvances(u, e); }

  @Post('runs') create(@CurrentUser() u: AuthUser, @Body() b: D.RunDto) { return this.runs.create(u, b.periodStart); }
  @Get('runs') list(@CurrentUser() u: AuthUser) { return this.runs.list(u); }
  @Get('runs/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.runs.get(u, id); }
  @Get('runs/:id/items/:itemId') item(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('itemId', ParseUUIDPipe) itemId: string) { return this.runs.item(u, id, itemId); }
  @Get('runs/:id/variance') variance(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.runs.variance(u, id); }
  @Get('runs/:id/transfer-list') transfers(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.runs.transferList(u, id); }
  @Post('runs/:id/calculate') @HttpCode(200) calculate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.runs.calculate(u, id); }
  @Post('runs/:id/verify-attendance') @HttpCode(200) verify(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.runs.verifyAttendance(u, id); }
  @Post('runs/:id/review') @HttpCode(200) review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.NoteDto2) { return this.runs.review(u, id, b.note); }
  @Post('runs/:id/send-back') @HttpCode(200) back(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.runs.sendBack(u, id, b.reason); }
  @Post('runs/:id/validate') @HttpCode(200) validate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.NoteDto2) { return this.runs.validate(u, id, b.note); }
  @Post('runs/:id/pay') @HttpCode(200) pay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.PayDto) { return this.runs.pay(u, id, b); }
  @Post('runs/:id/cancel') @HttpCode(200) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.runs.cancel(u, id, b.reason); }
}

@Controller('v1/me/hr/payslips')
@UserTypes('staff')
export class SelfPayslipController {
  constructor(private runs: PayrollRunsService) {}
  @Get() list(@CurrentUser() u: AuthUser) { return this.runs.myPayslips(u); }
  @Get(':id') one(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.runs.myPayslip(u, id); }
}
