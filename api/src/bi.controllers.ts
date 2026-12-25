import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { BiService } from './modules/bi/bi.service';
import * as D from './api.dto';

@Controller('v1/admin/bi')
@UserTypes('staff')
export class AdminBiController {
  constructor(private b: BiService) {}
  @Get('dashboard') dashboard(@CurrentUser() u: AuthUser, @Query() q: D.PeriodQuery) { return this.b.dashboard(u, q); }
  @Get('executive') executive(@CurrentUser() u: AuthUser, @Query() q: D.PeriodQuery) { return this.b.executive(u, q); }
}
