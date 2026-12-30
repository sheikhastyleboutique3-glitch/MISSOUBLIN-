import { openApiDoc } from './openapi-doc';
import { ServiceUnavailableException, BadRequestException, Body, Controller, Get, Headers, HttpCode, Inject, Ip, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Public } from './common/auth.guard';
import { AuthService, AuthUser } from './modules/identity/auth.service';
import { UsersService } from './modules/identity/users.service';
import { RolesService } from './modules/identity/roles.service';
import { AuthzService } from './modules/identity/authz.service';
import { OrgService } from './modules/org/org.service';
import { ApprovalsService } from './modules/approvals/approvals.service';
import { AuditService } from './modules/audit/audit.service';
import { MfaService } from './modules/identity/mfa.service';
import { PasswordResetService } from './modules/identity/password-reset.service';
import { SettingsService } from './modules/settings/settings.service';
import { RateLimit } from './common/rate-limit';
import { DB, Db } from './db/db';
import * as D from './api.dto';

@Controller('v1')
export class ApiController {
  constructor(private auth: AuthService, private users: UsersService, private roles: RolesService, private org: OrgService,
    private approvals: ApprovalsService, private audit: AuditService, private authz: AuthzService,
    private mfa: MfaService, private settings: SettingsService, @Inject(DB) private db: Db, private pw: PasswordResetService) {}

  @Public() @Get('/healthz') health() { return { status: 'ok' }; }
  /** Ready = the database answers. Load balancers and orchestrators should use this, not /healthz. */
  @Public() @Get('/readyz') async ready() { try { await this.db.query('select 1'); return { status: 'ready' }; } catch { throw new ServiceUnavailableException({ code: 'not_ready' }); } }

  @Public() @RateLimit('auth') @Post('auth/login') @HttpCode(200)
  login(@Body() b: D.LoginDto, @Ip() ip: string, @Headers('user-agent') ua?: string) { { const id = b.identifier ?? b.email; if (!id) throw new BadRequestException({ code: 'missing_identifier' }); return this.auth.login(id, b.password, ip, ua); } }
  @Public() @RateLimit('auth') @Post('auth/mfa') @HttpCode(200)
  mfaLogin(@Body() b: D.MfaLoginDto, @Ip() ip: string, @Headers('user-agent') ua?: string) { return this.auth.completeMfa(b.mfaToken, b.code, ip, ua); }
  @Public() @RateLimit('auth') @Post('auth/refresh') @HttpCode(200)
  refresh(@Body() b: D.RefreshDto, @Headers('user-agent') ua?: string) { return this.auth.refresh(b.refreshToken, ua); }
  @Public() @Post('auth/logout') @HttpCode(204)
  async logout(@Body() b: D.RefreshDto) { await this.auth.logout(b.refreshToken); }

  @Get('me') me(@CurrentUser() u: AuthUser) { return u; }
  /** The API description, for developers of the apps. Needs a sign-in (any account): it lists every route, so it is not public. */
  @Get('openapi.json') openapi() { return openApiDoc(); }
  @Get('staff/directory') directory(@CurrentUser() u: AuthUser) { return this.users.directory(u); }
  @Get('me/profile') profile(@CurrentUser() u: AuthUser) { return this.users.profile(u); }
  @Patch('me/language') language(@CurrentUser() u: AuthUser, @Body() b: D.LanguageDto) { return this.users.setOwnLanguage(u, b.language); }

  @RateLimit('auth') @Post('me/password') @HttpCode(200) changePassword(@CurrentUser() u: AuthUser, @Body() b: D.ChangePasswordDto, @Ip() ip: string) { return this.auth.changePassword(u.id, b.currentPassword, b.newPassword, ip); }
  @Post('me/mfa/setup') mfaSetup(@CurrentUser() u: AuthUser) { return this.mfa.setup(u); }
  @Post('me/mfa/enable') @HttpCode(200) mfaEnable(@CurrentUser() u: AuthUser, @Body() b: D.CodeDto) { return this.mfa.enable(u, b.code); }
  @Post('me/mfa/disable') @HttpCode(204) async mfaDisable(@CurrentUser() u: AuthUser, @Body() b: D.DisableMfaDto) { await this.mfa.disable(u, b.password, b.code); }
  @Public() @RateLimit('auth') @Post('auth/password/forgot') @HttpCode(200) forgot(@Body() b: D.PhoneDto) { return this.pw.requestCode(b.phone); }
  @Public() @RateLimit('auth') @Post('auth/password/reset') @HttpCode(200) resetCode(@Body() b: D.ResetWithCodeDto, @Ip() ip: string) { return this.pw.resetWithCode(b.phone, b.code, b.password, ip); }
  @Public() @RateLimit('auth') @Post('auth/password/reset-link') @HttpCode(200) resetLink(@Body() b: D.ResetWithLinkDto, @Ip() ip: string) { return this.pw.resetWithLink(b.token, b.password, ip); }
  @Post('users/:id/password-reset-link') issueLink(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.pw.issueLink(u, id, b.reason); }
  @Post('users/:id/mfa-reset') @HttpCode(204)
  async mfaReset(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { await this.mfa.adminReset(u, id, b.reason); }

  @Get('settings') getSettings(@CurrentUser() u: AuthUser) { return this.settings.getAll(u); }
  @Patch('settings/:key') setSetting(@CurrentUser() u: AuthUser, @Param('key') key: string, @Body() b: D.SettingDto) { return this.settings.set(u, key, b.value, b.reason); }

  @Get('branches') branches(@CurrentUser() u: AuthUser) { return this.org.listBranches(u); }
  @Post('branches') createBranch(@CurrentUser() u: AuthUser, @Body() b: D.CreateBranchDto) { return this.org.createBranch(u, b); }
  @Get('departments') departments(@CurrentUser() u: AuthUser) { return this.org.listDepartments(u); }
  @Post('departments') createDepartment(@CurrentUser() u: AuthUser, @Body() b: D.CreateDepartmentDto) { return this.org.createDepartment(u, b); }

  @Get('users') listUsers(@CurrentUser() u: AuthUser, @Query('type') type?: string) { return this.users.list(u, type); }
  @Get('roles') listRoles(@CurrentUser() u: AuthUser) { return this.roles.list(u); }
  @Post('users') createUser(@CurrentUser() u: AuthUser, @Body() b: D.CreateUserDto) { return this.users.create(u, b); }
  @Patch('users/:id/status')
  status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.StatusDto) { return this.users.setStatus(u, id, b.status, b.reason); }

  @Post('role-requests') roleRequest(@CurrentUser() u: AuthUser, @Body() b: D.RoleRequestDto) { return this.roles.requestAssignment(u, b); }
  @Get('approvals/pending') pending(@CurrentUser() u: AuthUser) { return this.approvals.listPending(u); }
  @Post('approvals/:id/decision') @HttpCode(200)
  decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.DecisionDto) { return this.approvals.decide(u, id, b.decision, b.comment); }

  @Get('audit') async auditLog(@CurrentUser() u: AuthUser, @Query('entityType') entityType?: string, @Query('entityId', new ParseUUIDPipe({ optional: true })) entityId?: string) {
    await this.authz.assert(u.id, 'audit.read');
    return this.audit.list(u.companyId, { entityType, entityId });
  }
}
