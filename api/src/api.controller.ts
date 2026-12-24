import { Body, Controller, Get, Headers, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Public } from './common/auth.guard';
import { AuthService, AuthUser } from './modules/identity/auth.service';
import { UsersService } from './modules/identity/users.service';
import { RolesService } from './modules/identity/roles.service';
import { AuthzService } from './modules/identity/authz.service';
import { OrgService } from './modules/org/org.service';
import { ApprovalsService } from './modules/approvals/approvals.service';
import { AuditService } from './modules/audit/audit.service';
import * as D from './api.dto';

@Controller('v1')
export class ApiController {
  constructor(private auth: AuthService, private users: UsersService, private roles: RolesService, private org: OrgService,
    private approvals: ApprovalsService, private audit: AuditService, private authz: AuthzService) {}

  @Public() @Get('/healthz') health() { return { status: 'ok' }; }

  @Public() @Post('auth/login') @HttpCode(200)
  login(@Body() b: D.LoginDto, @Ip() ip: string, @Headers('user-agent') ua?: string) { return this.auth.login(b.email, b.password, ip, ua); }
  @Public() @Post('auth/refresh') @HttpCode(200)
  refresh(@Body() b: D.RefreshDto, @Headers('user-agent') ua?: string) { return this.auth.refresh(b.refreshToken, ua); }
  @Public() @Post('auth/logout') @HttpCode(204)
  async logout(@Body() b: D.RefreshDto) { await this.auth.logout(b.refreshToken); }

  @Get('me') me(@CurrentUser() u: AuthUser) { return u; }
  @Patch('me/language') language(@CurrentUser() u: AuthUser, @Body() b: D.LanguageDto) { return this.users.setOwnLanguage(u, b.language); }

  @Get('branches') branches(@CurrentUser() u: AuthUser) { return this.org.listBranches(u); }
  @Post('branches') createBranch(@CurrentUser() u: AuthUser, @Body() b: D.CreateBranchDto) { return this.org.createBranch(u, b); }
  @Get('departments') departments(@CurrentUser() u: AuthUser) { return this.org.listDepartments(u); }
  @Post('departments') createDepartment(@CurrentUser() u: AuthUser, @Body() b: D.CreateDepartmentDto) { return this.org.createDepartment(u, b); }

  @Get('users') listUsers(@CurrentUser() u: AuthUser) { return this.users.list(u); }
  @Post('users') createUser(@CurrentUser() u: AuthUser, @Body() b: D.CreateUserDto) { return this.users.create(u, b); }
  @Patch('users/:id/status')
  status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.StatusDto) { return this.users.setStatus(u, id, b.status, b.reason); }

  @Post('role-requests') roleRequest(@CurrentUser() u: AuthUser, @Body() b: D.RoleRequestDto) { return this.roles.requestAssignment(u, b); }
  @Get('approvals/pending') pending(@CurrentUser() u: AuthUser) { return this.approvals.listPending(u); }
  @Post('approvals/:id/decision') @HttpCode(200)
  decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.DecisionDto) { return this.approvals.decide(u, id, b.decision, b.comment); }

  @Get('audit') async auditLog(@CurrentUser() u: AuthUser, @Query('entityType') entityType?: string, @Query('entityId') entityId?: string) {
    await this.authz.assert(u.id, 'audit.read');
    return this.audit.list(u.companyId, { entityType, entityId });
  }
}
