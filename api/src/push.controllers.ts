import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { PushService } from './modules/notifications/push.service';
import * as D from './api.dto';

/** Any signed-in account (customer, merchant, driver, staff) can register its own phone for push. */
@Controller('v1/push')
export class PushController {
  constructor(private p: PushService) {}
  @Get('status') async status(@CurrentUser() u: AuthUser) { return { ...this.p.status(), ...(await this.p.mine(u)) }; }
  @Post('subscriptions') @HttpCode(200) subscribe(@CurrentUser() u: AuthUser, @Body() b: D.PushSubscriptionDto) { return this.p.subscribe(u, b); }
  @Post('subscriptions/remove') @HttpCode(200) remove(@CurrentUser() u: AuthUser, @Body() b: D.PushEndpointDto) { return this.p.unsubscribe(u, b.endpoint); }
}
