import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { LegalContractsService } from './modules/corporate/contracts.service';
import { AssetsService } from './modules/corporate/assets.service';
import { ComplianceService } from './modules/corporate/compliance.service';
import { PoliciesService } from './modules/corporate/policies.service';
import { ClausesService } from './modules/corporate/clauses.service';
import { ItProblemsService } from './modules/corporate/it-problems.service';
import { RisksService } from './modules/corporate/risks.service';
import { InternalAuditService } from './modules/corporate/internal-audit.service';
import { ItTicketsService } from './modules/corporate/it-tickets.service';
import { ItChangesService } from './modules/corporate/it-changes.service';
import * as D from './api.dto';

@Controller('v1/admin/contract-clauses')
@UserTypes('staff')
export class AdminClausesController {
  constructor(private c: ClausesService) {}
  @Post() create(@CurrentUser() u: AuthUser, @Body() b: D.ClauseDto) { return this.c.create(u, b); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('language') language?: string, @Query('approved') approved?: string) { return this.c.list(u, { language, approvedOnly: approved === 'true' }); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.get(u, id); }
  @Post(':id/draft') @HttpCode(200) draft(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ClauseBodyDto) { return this.c.draft(u, id, b.body); }
  @Post(':id/approve') @HttpCode(200) approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.approve(u, id); }
  @Post(':id/active') @HttpCode(200) active(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ClauseActiveDto) { return this.c.setActive(u, id, b.active); }
}

@Controller('v1/admin/contracts')
@UserTypes('staff')
export class AdminContractsController {
  constructor(private c: LegalContractsService, private k: ClausesService) {}
  @Post() create(@CurrentUser() u: AuthUser, @Body() b: D.LegalContractDto) { return this.c.create(u, b); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('kind') kind?: string) { return this.c.list(u, { status, kind }); }
  @Get('expiring') expiring(@CurrentUser() u: AuthUser, @Query('days', new ParseIntPipe({ optional: true })) days?: number) { return this.c.expiring(u, days); }
  @Post('expiry-check') @HttpCode(200) check(@CurrentUser() u: AuthUser) { return this.c.runExpiryCheck(u); }
  @Get(':id/clauses') clauses(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.k.ofContract(u, id); }
  @Post(':id/clauses') addClause(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ContractClauseDto) { return this.k.addToContract(u, id, b.clauseId); }
  @Post(':id/clauses/:clauseId/remove') @HttpCode(200) removeClause(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('clauseId', ParseUUIDPipe) c: string) { return this.k.removeFromContract(u, id, c); }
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
  @Get('holders') holders(@CurrentUser() u: AuthUser) { return this.a.holders(u); }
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

@Controller('v1/admin/governance')
@UserTypes('staff')
export class AdminGovernanceController {
  constructor(private p: PoliciesService) {}
  @Post('policies') create(@CurrentUser() u: AuthUser, @Body() b: D.PolicyDto) { return this.p.create(u, b); }
  @Get('policies') list(@CurrentUser() u: AuthUser) { return this.p.list(u); }
  @Get('policies/pending-for-me') pending(@CurrentUser() u: AuthUser) { return this.p.pendingFor(u); }
  @Get('policies/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.get(u, id); }
  @Get('policies/:id/read') read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.read(u, id); }
  @Get('policies/:id/coverage') coverage(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.coverage(u, id); }
  @Post('policies/:id/versions') version(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.PolicyVersionDto) { return this.p.newVersion(u, id, b); }
  @Post('policies/:id/draft') @HttpCode(200) draft(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.PolicyDraftPatchDto) { return this.p.editDraft(u, id, b); }
  @Put('policies/:id/audience') audience(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.PolicyAudienceDto) { return this.p.setAudience(u, id, b); }
  @Post('policies/:id/submit') @HttpCode(200) submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.submit(u, id); }
  @Post('policies/:id/acknowledge') @HttpCode(200) ack(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.acknowledge(u, id); }
}

@Controller('v1/admin/risks')
@UserTypes('staff')
export class AdminRisksController {
  constructor(private r: RisksService) {}
  @Post() create(@CurrentUser() u: AuthUser, @Body() b: D.RiskDto) { return this.r.create(u, b); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('category') category?: string, @Query('high') high?: string) { return this.r.list(u, { status, category, high: high === 'true' }); }
  @Get('heatmap') heat(@CurrentUser() u: AuthUser) { return this.r.heatmap(u); }
  @Get('overdue-treatments') overdue(@CurrentUser() u: AuthUser) { return this.r.overdueTreatments(u); }
  @Post('treatments/:id/complete') @HttpCode(200) done(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.WorkNoteDto) { return this.r.completeTreatment(u, id, b.note); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.r.get(u, id); }
  @Post(':id/reassess') @HttpCode(200) reassess(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.RiskReassessDto) { return this.r.reassess(u, id, b); }
  @Post(':id/treatments') addT(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.RiskTreatmentDto) { return this.r.addTreatment(u, id, b); }
  @Post(':id/accept') @HttpCode(200) accept(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.r.requestAcceptance(u, id, b.reason); }
  @Post(':id/close') @HttpCode(200) close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.r.close(u, id, b.reason); }
}

@Controller('v1/admin/internal-audit')
@UserTypes('staff')
export class AdminInternalAuditController {
  constructor(private a: InternalAuditService) {}
  @Post('engagements') create(@CurrentUser() u: AuthUser, @Body() b: D.EngagementDto) { return this.a.createEngagement(u, b); }
  @Get('engagements') list(@CurrentUser() u: AuthUser) { return this.a.listEngagements(u); }
  @Get('engagements/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.a.getEngagement(u, id); }
  @Post('engagements/:id/advance') @HttpCode(200) adv(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.a.advance(u, id); }
  @Post('engagements/:id/findings') raise(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.FindingDto) { return this.a.raiseFinding(u, id, b); }
  @Get('mine') mine(@CurrentUser() u: AuthUser) { return this.a.mine(u); }
  @Get('overdue-actions') overdue(@CurrentUser() u: AuthUser) { return this.a.overdueActions(u); }
  @Post('findings/:id/respond') @HttpCode(200) respond(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ResponseDto) { return this.a.respond(u, id, b.response); }
  @Post('findings/:id/actions') addA(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.IaActionDto) { return this.a.addAction(u, id, b); }
  @Post('findings/:id/close') @HttpCode(200) close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.a.closeFinding(u, id); }
  @Post('findings/:id/accept') @HttpCode(200) accept(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.a.requestAcceptance(u, id, b.reason); }
  @Post('actions/:id/complete') @HttpCode(200) complete(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.WorkNoteDto) { return this.a.completeAction(u, id, b.note); }
  @Post('actions/:id/verify') @HttpCode(200) verify(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.VerifyActionDto) { return this.a.verifyAction(u, id, b); }
}

@Controller('v1/admin/it')
@UserTypes('staff')
export class AdminItController {
  constructor(private t: ItTicketsService, private c: ItChangesService, private p: ItProblemsService) {}
  @Post('problems') createProblem(@CurrentUser() u: AuthUser, @Body() b: D.ItProblemDto) { return this.p.create(u, b); }
  @Get('problems') problems(@CurrentUser() u: AuthUser, @Query('status') status?: string) { return this.p.list(u, status); }
  @Get('problems/:id') problem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.get(u, id); }
  @Post('problems/:id/link') @HttpCode(200) linkProblem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItProblemLinkDto) { return this.p.link(u, id, b.ticketId); }
  @Post('problems/:id/known-error') @HttpCode(200) knownError(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItWorkaroundDto) { return this.p.knownError(u, id, b.workaround); }
  @Post('problems/:id/resolve') @HttpCode(200) resolveProblem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItRootCauseDto) { return this.p.resolve(u, id, b); }
  @Post('problems/:id/close') @HttpCode(200) closeProblem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.close(u, id); }
  @Get('tickets/:id/problem') ticketProblem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.p.forTicket(u, id); }
  @Post('tickets') create(@CurrentUser() u: AuthUser, @Body() b: D.ItTicketDto) { return this.t.create(u, b); }
  @Get('tickets') list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('mine') mine?: string, @Query('breached') breached?: string) { return this.t.list(u, { status, mine: mine === 'true', breached: breached === 'true' }); }
  @Get('tickets/summary') summary(@CurrentUser() u: AuthUser) { return this.t.summary(u); }
  @Get('tickets/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.t.get(u, id); }
  @Post('tickets/:id/assign') @HttpCode(200) assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItAssignDto) { return this.t.assign(u, id, b.assigneeId); }
  @Post('tickets/:id/start') @HttpCode(200) start(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.t.start(u, id); }
  @Post('tickets/:id/comments') comment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItCommentDto) { return this.t.comment(u, id, b); }
  @Post('tickets/:id/ask') @HttpCode(200) ask(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItQuestionDto) { return this.t.askRequester(u, id, b.question); }
  @Post('tickets/:id/priority') @HttpCode(200) prio(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItPriorityDto) { return this.t.setPriority(u, id, b.priority, b.reason); }
  @Post('tickets/:id/resolve') @HttpCode(200) resolve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItResolveDto) { return this.t.resolve(u, id, b.resolution); }
  @Post('tickets/:id/close') @HttpCode(200) close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.t.close(u, id); }
  @Post('tickets/:id/reopen') @HttpCode(200) reopen(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.t.reopen(u, id, b.reason); }
  @Post('tickets/:id/cancel') @HttpCode(200) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.t.cancel(u, id, b.reason); }
  @Post('tickets/:id/link-change') @HttpCode(200) link(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItLinkDto) { return this.t.linkChange(u, id, b.changeId); }
  @Get('targets') targets(@CurrentUser() u: AuthUser) { return this.t.targets(u); }
  @Post('targets') @HttpCode(200) setTarget(@CurrentUser() u: AuthUser, @Body() b: D.ItTargetDto) { return this.t.setTarget(u, b); }

  @Post('changes') createChange(@CurrentUser() u: AuthUser, @Body() b: D.ItChangeDto) { return this.c.create(u, b); }
  @Get('changes') changes(@CurrentUser() u: AuthUser, @Query('status') status?: string) { return this.c.list(u, status); }
  @Get('changes/reviews-due') reviewsDue(@CurrentUser() u: AuthUser) { return this.c.reviewsDue(u); }
  @Get('changes/:id') change(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.get(u, id); }
  @Post('changes/:id/submit') @HttpCode(200) submitChange(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.submit(u, id); }
  @Post('changes/:id/start') @HttpCode(200) startChange(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.start(u, id); }
  @Post('changes/:id/finish') @HttpCode(200) finishChange(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ItChangeFinishDto) { return this.c.finish(u, id, b); }
  @Post('changes/:id/review') @HttpCode(200) reviewChange(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.WorkNoteDto) { return this.c.review(u, id, b.note); }
  @Post('changes/:id/cancel') @HttpCode(200) cancelChange(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.c.cancel(u, id, b.reason); }
}
