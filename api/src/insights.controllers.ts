import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { RateLimit } from './common/rate-limit';
import { AuthUser } from './modules/identity/auth.service';
import { AuthzService } from './modules/identity/authz.service';
import { InsightsService } from './modules/insights/insights.service';
import { InsightsAskService } from './modules/insights/insights-ask.service';
import * as D from './api.dto';

@Controller('v1/admin/insights')
@UserTypes('staff')
export class AdminInsightsController {
  constructor(private i: InsightsService, private a: InsightsAskService, private authz: AuthzService) {}
  @Get() async get(@CurrentUser() u: AuthUser) { await this.authz.assertAny(u.id, 'bi.read'); return this.i.present(await this.i.forCompany(u), u.language); }
  @Get('status') async status(@CurrentUser() u: AuthUser) { await this.authz.assertAny(u.id, 'bi.read'); return this.a.status(); }
  @RateLimit('auth') @Post('ask') @HttpCode(200) async ask(@CurrentUser() u: AuthUser, @Body() b: D.InsightAskDto) { await this.authz.assertAny(u.id, 'bi.read'); return this.a.ask(u, 'company', b.question); }
}

@Controller('v1/merchant/insights')
@UserTypes('merchant')
export class MerchantInsightsController {
  constructor(private i: InsightsService, private a: InsightsAskService) {}
  @Get() async get(@CurrentUser() u: AuthUser) { return this.i.present(await this.i.forMerchant(u), u.language); }
  @RateLimit('auth') @Post('ask') @HttpCode(200) ask(@CurrentUser() u: AuthUser, @Body() b: D.InsightAskDto) { return this.a.ask(u, 'merchant', b.question); }
}
