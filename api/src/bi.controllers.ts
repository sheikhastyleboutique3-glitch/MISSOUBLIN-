import { Body, Controller, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { BiService } from './modules/bi/bi.service';
import { ManagementAssistantService } from './modules/bi/management-assistant.service';
import * as D from './api.dto';

@Controller('v1/admin/bi')
@UserTypes('staff')
export class AdminBiController {
  constructor(private b: BiService, private a: ManagementAssistantService) {}
  @Get('dashboard') dashboard(@CurrentUser() u: AuthUser, @Query() q: D.PeriodQuery) { return this.b.dashboard(u, q); }
  @Get('dashboard.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="dashboard.csv"')
  dashboardCsv(@CurrentUser() u: AuthUser, @Query() q: D.PeriodQuery) { return this.b.dashboardCsv(u, q); }
  @Get('trend') trend(@CurrentUser() u: AuthUser, @Query() q: D.PeriodQuery) { return this.b.trend(u, q); }
  @Get('trend.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="daily.csv"')
  trendCsv(@CurrentUser() u: AuthUser, @Query() q: D.PeriodQuery) { return this.b.trendCsv(u, q); }
  @Get('assistant') caps() { return this.a.capabilities(); }
  @Post('assistant/ask') @HttpCode(200) ask(@CurrentUser() u: AuthUser, @Body() b: D.AskDto) { return this.a.ask(u, b.question, { from: b.from, to: b.to }); }
  @Get('executive') executive(@CurrentUser() u: AuthUser, @Query() q: D.PeriodQuery) { return this.b.executive(u, q); }
}
