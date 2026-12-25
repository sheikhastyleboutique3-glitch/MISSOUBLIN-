import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { MerchantSettlementsService } from './modules/settlements/merchant-settlements.service';
import { DriverSettlementsService } from './modules/settlements/driver-settlements.service';
import * as D from './api.dto';

const upTo = (v?: string) => v ?? new Date().toISOString().slice(0, 10);

@Controller('v1/admin/finance/settlements')
@UserTypes('staff')
export class AdminSettlementsController {
  constructor(private m: MerchantSettlementsService, private d: DriverSettlementsService) {}

  @Get('merchants/balances') mBalances(@CurrentUser() u: AuthUser) { return this.m.balances(u); }
  @Get('merchants/preview') mPreview(@CurrentUser() u: AuthUser, @Query('merchantId', ParseUUIDPipe) id: string, @Query('upTo') t?: string) { return this.m.preview(u, id, upTo(t)); }
  @Post('merchants') mCreate(@CurrentUser() u: AuthUser, @Body() b: D.SettlementDto) { return this.m.create(u, b.partyId, b.upTo); }
  @Get('merchants') mList(@CurrentUser() u: AuthUser, @Query('merchantId') id?: string) { return this.m.list(u, id); }
  @Get('merchants/:id') mGet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.m.get(u, id); }
  @Post('merchants/:id/submit') @HttpCode(200) mSubmit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.m.submit(u, id); }
  @Post('merchants/:id/cancel') @HttpCode(200) mCancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.m.cancel(u, id, b.reason); }
  @Post('merchants/:id/pay') @HttpCode(200) mPay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.SettlementPayDto) { return this.m.pay(u, id, b); }
  @Post('merchant-adjustments') mAdjust(@CurrentUser() u: AuthUser, @Body() b: D.MerchantAdjustmentDto) { return this.m.requestAdjustment(u, b); }

  @Get('drivers/parties') dParties(@CurrentUser() u: AuthUser) { return this.d.parties(u); }
  @Get('drivers/preview') dPreview(@CurrentUser() u: AuthUser, @Query('driverId', ParseUUIDPipe) id: string, @Query('upTo') t?: string) { return this.d.preview(u, id, upTo(t)); }
  @Post('drivers') dCreate(@CurrentUser() u: AuthUser, @Body() b: D.SettlementDto) { return this.d.create(u, b.partyId, b.upTo); }
  @Get('drivers') dList(@CurrentUser() u: AuthUser, @Query('driverId') id?: string) { return this.d.list(u, id); }
  @Get('drivers/:id') dGet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.d.get(u, id); }
  @Post('drivers/:id/submit') @HttpCode(200) dSubmit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.d.submit(u, id); }
  @Post('drivers/:id/cancel') @HttpCode(200) dCancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.d.cancel(u, id, b.reason); }
  @Post('drivers/:id/pay') @HttpCode(200) dPay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.SettlementPayDto) { return this.d.pay(u, id, b); }
  @Post('driver-adjustments') dAdjust(@CurrentUser() u: AuthUser, @Body() b: D.DriverAdjustmentDto) { return this.d.requestAdjustment(u, b); }
}

@Controller('v1/merchant/settlements')
@UserTypes('merchant')
export class MerchantSettlementsController {
  constructor(private m: MerchantSettlementsService) {}
  @Get() list(@CurrentUser() u: AuthUser) { return this.m.mineList(u); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.m.mineGet(u, id); }
}

@Controller('v1/driver/earnings')
@UserTypes('driver')
export class DriverEarningsController {
  constructor(private d: DriverSettlementsService) {}
  @Get() mine(@CurrentUser() u: AuthUser) { return this.d.mine(u); }
}
