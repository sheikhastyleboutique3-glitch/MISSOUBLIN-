import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { EmployeesService } from './modules/hr/employees.service';
import { ContractsService } from './modules/hr/contracts.service';
import { AttendanceService } from './modules/hr/attendance.service';
import { LeaveService } from './modules/hr/leave.service';
import { RecruitmentService } from './modules/hr/recruitment.service';
import * as D from './api.dto';

const today = () => new Date().toISOString().slice(0, 10);
const range = (from?: string, to?: string) => [from ?? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), to ?? today()] as const;

@Controller('v1/admin/hr')
@UserTypes('staff')
export class AdminHrController {
  constructor(private emp: EmployeesService, private contracts: ContractsService, private att: AttendanceService, private leave: LeaveService, private rec: RecruitmentService) {}

  @Get('positions') positions(@CurrentUser() u: AuthUser) { return this.emp.listPositions(u); }
  @Post('positions') position(@CurrentUser() u: AuthUser, @Body() b: D.PositionDto) { return this.emp.createPosition(u, b); }
  @Get('employees') list(@CurrentUser() u: AuthUser, @Query('q') q?: string, @Query('status') status?: string, @Query('branchId') branchId?: string) { return this.emp.list(u, { q, status, branchId }); }
  @Post('employees') create(@CurrentUser() u: AuthUser, @Body() b: D.EmployeeDto) { return this.emp.create(u, b); }
  @Get('employees/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.emp.get(u, id); }
  @Patch('employees/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.EmployeeUpdateDto) { return this.emp.update(u, id, b); }
  @Get('employees/:id/events') events(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.emp.events(u, id); }
  @Post('employees/:id/tasks') task(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.HrTaskDto) { return this.emp.addTask(u, id, b.kind, b.title); }
  @Post('tasks/:id/done') @HttpCode(200) taskDone(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.emp.completeTask(u, id); }
  @Post('employees/:id/activate') @HttpCode(200) activate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.emp.activate(u, id); }
  @Post('employees/:id/transfer') transfer(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.TransferEmployeeDto) { return this.emp.requestTransfer(u, id, b); }
  @Post('employees/:id/termination') terminate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.TerminateDto) { return this.emp.requestTermination(u, id, b); }

  @Post('employees/:id/contracts') draft(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ContractDto) { return this.contracts.draft(u, id, b); }
  @Get('employees/:id/contracts') contractsOf(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.contracts.forEmployee(u, id); }
  @Post('contracts/:id/submit') @HttpCode(200) submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.contracts.submit(u, id); }
  @Get('contracts/expiring') expiring(@CurrentUser() u: AuthUser, @Query('days') d?: string) { return this.contracts.expiring(u, Math.min(Math.max(Number(d ?? 30) || 30, 0), 365)); }

  @Post('shifts') template(@CurrentUser() u: AuthUser, @Body() b: D.ShiftTemplateDto) { return this.att.createTemplate(u, b); }
  @Get('shifts') templates(@CurrentUser() u: AuthUser) { return this.att.listTemplates(u); }
  @Post('employees/:id/schedule') assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssignShiftDto) { return this.att.assign(u, id, b.templateId, b.dates); }
  @Get('employees/:id/schedule') schedule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.att.scheduleOf(u, id, a, b); }
  @Get('employees/:id/attendance') records(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.att.records(u, id, a, b); }
  @Get('employees/:id/attendance/summary') summary(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.att.summaryFor(u, id, a, b); }
  @Post('attendance/corrections') correction(@CurrentUser() u: AuthUser, @Body() b: D.CorrectionDto) { return this.att.requestCorrection(u, b); }
  @Post('attendance/:id/overtime/approve') @HttpCode(200) overtime(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.att.approveOvertime(u, id); }

  @Post('leave/types') leaveType(@CurrentUser() u: AuthUser, @Body() b: D.LeaveTypeDto) { return this.leave.createType(u, b); }
  @Get('leave/types') leaveTypes(@CurrentUser() u: AuthUser) { return this.leave.listTypes(u); }
  @Post('employees/:id/leave/grant') grant(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.GrantLeaveDto) { return this.leave.grant(u, id, b.leaveTypeId, b.days, b.reason); }
  @Get('employees/:id/leave/balances') balances(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.leave.balancesOf(u, id); }
  @Post('holidays') holiday(@CurrentUser() u: AuthUser, @Body() b: D.HolidayDto) { return this.leave.addHoliday(u, b.day, b.name); }
  @Get('holidays') holidays(@CurrentUser() u: AuthUser, @Query('year') y?: string) { return this.leave.holidays(u, y === undefined ? new Date().getUTCFullYear() : Math.trunc(Number(y))); }
  @Get('leave/pending') pending(@CurrentUser() u: AuthUser) { return this.leave.pending(u); }
  @Post('leave/requests/:id/decision') @HttpCode(200) decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.LeaveDecisionDto) { return this.leave.decide(u, id, b); }
  @Get('leave/calendar') calendar(@CurrentUser() u: AuthUser, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.leave.calendar(u, a, b < a ? a : b); }

  @Post('vacancies') vacancy(@CurrentUser() u: AuthUser, @Body() b: D.VacancyDto) { return this.rec.createVacancy(u, b); }
  @Get('vacancies') vacancies(@CurrentUser() u: AuthUser) { return this.rec.listVacancies(u); }
  @Post('vacancies/:id/status') @HttpCode(200) vacancyStatus(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.VacancyStatusDto) { return this.rec.setVacancyStatus(u, id, b.status); }
  @Post('candidates') candidate(@CurrentUser() u: AuthUser, @Body() b: D.CandidateDto) { return this.rec.addCandidate(u, b); }
  @Get('candidates') candidates(@CurrentUser() u: AuthUser, @Query('q') q?: string) { return this.rec.listCandidates(u, q); }
  @Post('vacancies/:id/applications') apply(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ApplyDto) { return this.rec.apply(u, id, b.candidateId); }
  @Get('vacancies/:id/applications') applications(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rec.listApplications(u, id); }
  @Post('applications/:id/advance') @HttpCode(200) advance(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AdvanceDto) { return this.rec.advance(u, id, b.stage); }
  @Post('applications/:id/interviews') interview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.InterviewDto) { return this.rec.scheduleInterview(u, id, b); }
  @Post('applications/:id/decision') @HttpCode(200) hire(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.HireDecisionDto) { return this.rec.decide(u, id, b); }
  @Get('interviews/mine') myInterviews(@CurrentUser() u: AuthUser) { return this.rec.myInterviews(u); }
  @Post('interviews/:id/evaluation') @HttpCode(200) evaluate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.EvaluationDto) { return this.rec.evaluate(u, id, b); }
}

/** Employee self-service: only ever the signed-in person's own records. */
@Controller('v1/me/hr')
@UserTypes('staff')
export class SelfHrController {
  constructor(private emp: EmployeesService, private contracts: ContractsService, private att: AttendanceService, private leave: LeaveService) {}
  @Get('profile') profile(@CurrentUser() u: AuthUser) { return this.emp.me(u); }
  @Get('contract') contract(@CurrentUser() u: AuthUser) { return this.contracts.mine(u); }
  @Post('clock-in') clockIn(@CurrentUser() u: AuthUser) { return this.att.clockIn(u); }
  @Post('clock-out') @HttpCode(200) clockOut(@CurrentUser() u: AuthUser) { return this.att.clockOut(u); }
  @Get('attendance') attendance(@CurrentUser() u: AuthUser, @Query('from') f?: string, @Query('to') t?: string) { const [a, b] = range(f, t); return this.att.mine(u, a, b); }
  @Post('attendance/corrections') correction(@CurrentUser() u: AuthUser, @Body() b: D.CorrectionDto) { return this.att.requestCorrection(u, { ...b, employeeId: undefined }); }
  @Get('leave/balances') balances(@CurrentUser() u: AuthUser) { return this.leave.myBalances(u); }
  @Get('leave/types') types(@CurrentUser() u: AuthUser) { return this.leave.listTypes(u); }
  @Get('leave/requests') requests(@CurrentUser() u: AuthUser) { return this.leave.mine(u); }
  @Post('leave/requests') request(@CurrentUser() u: AuthUser, @Body() b: D.LeaveRequestDto) { return this.leave.request(u, b); }
  @Post('leave/requests/:id/cancel') @HttpCode(200) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.leave.cancel(u, id); }
}
