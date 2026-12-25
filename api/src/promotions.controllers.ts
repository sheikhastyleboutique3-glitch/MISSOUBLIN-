import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { PromotionsService } from './modules/promotions/promotions.service';
import * as D from './api.dto';

@Controller('v1/admin/promotions')
@UserTypes('staff')
export class AdminPromotionsController {
  constructor(private p: PromotionsService) {}
  @Post() create(@CurrentUser() u: AuthUser, @Body() b: D.PromotionDto) { return this.p.create(u, b); }
  @Get() list(@CurrentUser() u: AuthUser) { return this.p.list(u); }
  @Post('loyalty/adjust') @HttpCode(200) adjust(@CurrentUser() u: AuthUser, @Body() b: D.AdjustPointsDto) { return this.p.adjust(u, b.customerId, b.points, b.note); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.get(u, id); }
  @Post(':id/submit') @HttpCode(200) submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.submit(u, id); }
  @Post(':id/pause') @HttpCode(200) pause(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.setPaused(u, id, true); }
  @Post(':id/resume') @HttpCode(200) resume(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.setPaused(u, id, false); }
}

@Controller('v1/shop')
@UserTypes('customer')
export class ShopPromotionsController {
  constructor(private p: PromotionsService) {}
  @Post('coupons/check') @HttpCode(200) check(@CurrentUser() u: AuthUser, @Body() b: D.CouponCheckDto) { return this.p.quote(u, b.code); }
  @Get('loyalty') loyalty(@CurrentUser() u: AuthUser) { return this.p.myLoyalty(u); }
  @Post('loyalty/redeem') @HttpCode(200) redeem(@CurrentUser() u: AuthUser, @Body() b: D.RedeemPointsDto) { return this.p.redeem(u, b.points); }
}
