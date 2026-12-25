import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { JobsService } from './modules/workflow/jobs.service';
import * as D from './api.dto';

@Controller('v1/admin/workflow')
@UserTypes('staff')
export class AdminWorkflowController {
  constructor(private j: JobsService) {}
  @Get('jobs') list(@CurrentUser() u: AuthUser) { return this.j.list(u); }
  @Get('runs') runs(@CurrentUser() u: AuthUser, @Query('job') job?: string) { return this.j.runs(u, job); }
  @Post('jobs/:key/config') @HttpCode(200) config(@CurrentUser() u: AuthUser, @Param('key') key: string, @Body() b: D.JobConfigDto) { return this.j.update(u, key, b); }
  @Post('jobs/:key/run') @HttpCode(200) run(@CurrentUser() u: AuthUser, @Param('key') key: string) { return this.j.runNow(u, key); }
}
