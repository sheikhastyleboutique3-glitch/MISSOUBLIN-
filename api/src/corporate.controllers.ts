import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { LegalContractsService } from './modules/corporate/contracts.service';
import { AssetsService } from './modules/corporate/assets.service';
import { ComplianceService } from './modules/corporate/compliance.service';
import * as D from './api.dto';

@Controller('v1/admin/contracts')
@UserTypes('staff')
export class AdminContractsController {
  constructor(private c: LegalContractsService) {}
  @Post() create(@CurrentUser() u: AuthUser, @Body() b: D.LegalContractDto) { return this.c.create(u, b); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('kind') kind?: string) { return this.c.list(u, { status, kind }); }
  @Get('expiring') expiring(@CurrentUser() u: AuthUser, @Query('days', new ParseIntPipe({ optional: true })) days?: number) { return this.c.expiring(u, days); }
  @Post('expiry-check') @HttpCode(200) check(@CurrentUser() u: AuthUser) { return this.c.runExpiryCheck(u); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.get(u, id); }
  @Post(':id/submit') @HttpCode(200) submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.submit(u, id); }
  @Post(':id/amendments') amend(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.LegalContractAmendmentDto) { return this.c.requestAmendment(u, id, b); }
  @Post(':id/terminate') @HttpCode(200) terminate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.c.terminate(u, id, b.reason); }
}

@Controller('v1/admin/assets')
@UserTypes('staff')
export class AdminAssetsController {
  constructor(private a: AssetsService) {}
  @Post('categories') cat(@CurrentUser() u: AuthUser, @Body() b: D.AssetCategoryDto) { return this.a.createCategory(u, b); }
  @Get('categories') cats(@CurrentUser() u: AuthUser) { return this.a.categories(u); }
  @Post() register(@CurrentUser() u: AuthUser, @Body() b: D.AssetDto) { return this.a.register(u, b); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('categoryId') categoryId?: string, @Query('branchId') branchId?: string) { return this.a.list(u, { status, categoryId, branchId }); }
  @Get('maintenance-due') due(@CurrentUser() u: AuthUser, @Query('days', new ParseIntPipe({ optional: true })) days?: number) { return this.a.maintenanceDue(u, days); }
  @Get('held-by/:employeeId') heldBy(@CurrentUser() u: AuthUser, @Param('employeeId', ParseUUIDPipe) id: string) { return this.a.heldBy(u, id); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.a.get(u, id); }
  @Post(':id/assign') @HttpCode(200) assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssetAssignDto) { return this.a.assign(u, id, b); }
  @Post(':id/return') @HttpCode(200) ret(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssetReturnDto) { return this.a.takeBack(u, id, b); }
  @Post(':id/maintenance') @HttpCode(200) mOpen(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssetMaintenanceOpenDto) { return this.a.openMaintenance(u, id, b); }
  @Post(':id/maintenance/close') @HttpCode(200) mClose(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssetMaintenanceCloseDto) { return this.a.closeMaintenance(u, id, b); }
  @Post(':id/disposal') @HttpCode(200) dispose(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssetDisposalDto) { return this.a.requestDisposal(u, id, b); }
}

@Controller('v1/admin/compliance')
@UserTypes('staff')
export class AdminComplianceController {
  constructor(private c: ComplianceService) {}
  @Get('examples') examples(@CurrentUser() u: AuthUser) { return this.c.examples(u); }
  @Post('examples/import') @HttpCode(200) imp(@CurrentUser() u: AuthUser, @Body() b: D.ComplianceImportDto) { return this.c.importExamples(u, b.keys, b.ownerId); }
  @Get('summary') summary(@CurrentUser() u: AuthUser) { return this.c.summary(u); }
  @Post('due-check') @HttpCode(200) due(@CurrentUser() u: AuthUser) { return this.c.runDueCheck(u); }
  @Post() create(@CurrentUser() u: AuthUser, @Body() b: D.ComplianceDto) { return this.c.create(u, b); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('category') category?: string, @Query('overdue') overdue?: string) { return this.c.list(u, { status, category, overdue: overdue === 'true' }); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.get(u, id); }
  @Post(':id/update') @HttpCode(200) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CompliancePatchDto) { return this.c.update(u, id, b); }
  @Post(':id/verify') @HttpCode(200) verify(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ComplianceVerifyDto) { return this.c.verify(u, id, b); }
  @Post(':id/retire') @HttpCode(200) retire(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.c.retire(u, id, b.reason); }
  @Post(':id/complete') @HttpCode(200) complete(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ComplianceCycleDto) { return this.c.completeCycle(u, id, b); }
}
