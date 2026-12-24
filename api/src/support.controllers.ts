import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { TicketsService } from './modules/support/tickets.service';
import { CrmService } from './modules/crm/crm.service';
import { NotificationsService } from './modules/notifications/notifications.service';
import * as D from './api.dto';


@Controller('v1/shop')
@UserTypes('customer')
export class ShopSupportController {
  constructor(private tickets: TicketsService, private crm: CrmService) {}
  @Post('tickets') create(@CurrentUser() u: AuthUser, @Body() b: D.TicketDto) { return this.tickets.createOwn(u, b); }
  @Get('tickets') list(@CurrentUser() u: AuthUser) { return this.tickets.listOwn(u); }
  @Get('tickets/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tickets.getOwn(u, id); }
  @Post('tickets/:id/comments') @HttpCode(201) comment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CommentDto) { return this.tickets.commentOwn(u, id, b.body); }
  @Post('tickets/:id/rating') @HttpCode(201) rate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.RateDto) { return this.tickets.rate(u, id, b.rating, b.comment); }
  @Put('me/marketing-consent') consent(@CurrentUser() u: AuthUser, @Body() b: D.ConsentDto) { return this.crm.setConsent(u, b.consent); }
}

@Controller('v1/merchant')
@UserTypes('merchant')
export class MerchantSupportController {
  constructor(private tickets: TicketsService) {}
  @Post('tickets') create(@CurrentUser() u: AuthUser, @Body() b: D.TicketDto) { return this.tickets.createOwn(u, b); }
  @Get('tickets') list(@CurrentUser() u: AuthUser) { return this.tickets.listOwn(u); }
  @Get('tickets/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tickets.getOwn(u, id); }
  @Post('tickets/:id/comments') @HttpCode(201) comment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CommentDto) { return this.tickets.commentOwn(u, id, b.body); }
}

@Controller('v1/driver')
@UserTypes('driver')
export class DriverSupportController {
  constructor(private tickets: TicketsService) {}
  @Post('tickets') create(@CurrentUser() u: AuthUser, @Body() b: D.TicketDto) { return this.tickets.createOwn(u, b); }
  @Get('tickets') list(@CurrentUser() u: AuthUser) { return this.tickets.listOwn(u); }
  @Get('tickets/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tickets.getOwn(u, id); }
  @Post('tickets/:id/comments') @HttpCode(201) comment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CommentDto) { return this.tickets.commentOwn(u, id, b.body); }
}

@Controller('v1/admin/support')
@UserTypes('staff')
export class AdminSupportController {
  constructor(private tickets: TicketsService) {}
  @Post('tickets') create(@CurrentUser() u: AuthUser, @Body() b: D.StaffTicketDto) { return this.tickets.createForRequester(u, b); }
  @Get('tickets') list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('assigneeId') assigneeId?: string, @Query('category') category?: string, @Query('priority') priority?: string, @Query('q') q?: string, @Query('unassigned') unassigned?: string) {
    return this.tickets.list(u, { status, assigneeId, category, priority, q, unassigned: unassigned === 'true' });
  }
  @Get('tickets/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tickets.get(u, id); }
  @Post('tickets/:id/claim') @HttpCode(200) claim(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.tickets.claim(u, id); }
  @Post('tickets/:id/assign') @HttpCode(200) assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssignTicketDto) { return this.tickets.assign(u, id, b.assigneeId, b.reason); }
  @Post('tickets/:id/comments') @HttpCode(201) comment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.StaffCommentDto) { return this.tickets.comment(u, id, b.body, !!b.internal); }
  @Post('tickets/:id/status') @HttpCode(200) status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.TicketStatusDto) { return this.tickets.setStatus(u, id, b.status, b.note); }
  @Patch('tickets/:id/priority') priority(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.PriorityDto) { return this.tickets.setPriority(u, id, b.priority); }
  @Post('tickets/:id/refund') refund(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.RefundRequestDto) { return this.tickets.requestRefund(u, id, b); }
  @Get('metrics') metrics(@CurrentUser() u: AuthUser, @Query('from') from: string, @Query('to') to: string) {
    const f = from ?? new Date(Date.now() - 30 * 86400000).toISOString(); const t = to ?? new Date(Date.now() + 86400000).toISOString();
    return this.tickets.metrics(u, f, t);
  }
}

@Controller('v1/admin/crm')
@UserTypes('staff')
export class AdminCrmController {
  constructor(private crm: CrmService) {}
  @Get('customers') list(@CurrentUser() u: AuthUser, @Query('segment') segment?: string, @Query('q') q?: string) { return this.crm.list(u, { segment, q }); }
  @Get('customers/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.crm.get(u, id); }
  @Post('customers/:id/notes') note(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.NoteDto) { return this.crm.addNote(u, id, b.body); }
  @Post('customers/:id/followups') followup(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.FollowupDto) { return this.crm.addFollowup(u, id, b); }
  @Get('followups') mine(@CurrentUser() u: AuthUser, @Query('overdue') overdue?: string) { return this.crm.myFollowups(u, overdue === 'true'); }
  @Post('followups/:id/done') @HttpCode(200) done(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.crm.completeFollowup(u, id); }
}

@Controller('v1/notifications')
export class NotificationsController {
  constructor(private n: NotificationsService) {}
  @Get() list(@CurrentUser() u: AuthUser, @Query('unread') unread?: string) { return this.n.list(u, unread === 'true'); }
  @Post('read-all') @HttpCode(204) readAll(@CurrentUser() u: AuthUser) { return this.n.markAllRead(u); }
}
