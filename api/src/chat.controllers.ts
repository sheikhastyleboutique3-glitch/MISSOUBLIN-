import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { ChatService } from './modules/support/chat.service';
import { KbService } from './modules/support/kb.service';
import { CallsService } from './modules/support/calls.service';
import { Locale } from './i18n/i18n';
import * as D from './api.dto';

const after = (v?: string) => Math.max(Number(v) || 0, 0);

/** Same chat routes for customers, merchants (to support) and drivers (to dispatch). */
function requesterChat(type: 'customer' | 'merchant' | 'driver') {
  @Controller(`v1/${type === 'customer' ? 'shop' : type}/chat`)
  @UserTypes(type)
  class Ctl {
    constructor(readonly chat: ChatService) {}
    @Post() start(@CurrentUser() u: AuthUser) { return this.chat.start(u); }
    @Post(':id/messages') post(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ChatMessageDto) { return this.chat.post(u, id, b.body); }
    @Get(':id/messages') list(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('after') a?: string) { return this.chat.messages(u, id, after(a)); }
    @Post(':id/human') @HttpCode(200) human(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.chat.requestHuman(u, id); }
    @Post(':id/close') @HttpCode(200) close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.chat.closeOwn(u, id); }
    @Post(':id/rating') @HttpCode(201) rate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.RateDto) { return this.chat.rate(u, id, b.rating, b.comment); }
  }
  return Ctl;
}
export const ShopChatController = requesterChat('customer');
export const MerchantChatController = requesterChat('merchant');
export const DriverChatController = requesterChat('driver');

@Controller('v1/shop/help')
@UserTypes('customer')
export class HelpController {
  constructor(private kb: KbService) {}
  @Get() search(@CurrentUser() u: AuthUser, @Query('q') q = '') { return this.kb.search(u.companyId, q, u.language as Locale, 3); }
}

@Controller('v1/admin/chat')
@UserTypes('staff')
export class AdminChatController {
  constructor(private chat: ChatService) {}
  @Get('queue') queue(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('mine') mine?: string) { return this.chat.queue(u, { status, mine: mine === 'true' }); }
  @Get('search') search(@CurrentUser() u: AuthUser, @Query('q') q = '') { return this.chat.search(u, q); }
  @Post(':id/claim') @HttpCode(200) claim(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.chat.claim(u, id); }
  @Get(':id/messages') messages(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('after') a?: string) { return this.chat.staffMessages(u, id, after(a)); }
  @Post(':id/messages') send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.StaffCommentDto) { return this.chat.send(u, id, b.body, !!b.internal); }
  @Post(':id/transfer') @HttpCode(200) transfer(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ChatTransferDto) { return this.chat.transfer(u, id, b.assigneeId, b.reason); }
  @Post(':id/escalate') @HttpCode(200) escalate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.chat.escalate(u, id, b.reason); }
  @Post(':id/ticket') toTicket(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ChatToTicketDto) { return this.chat.toTicket(u, id, b); }
  @Post(':id/close') @HttpCode(200) close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CloseChatDto) { return this.chat.close(u, id, b.outcome, b.note); }
}

@Controller('v1/admin/support')
@UserTypes('staff')
export class AdminKbCallsController {
  constructor(private kb: KbService, private calls: CallsService) {}
  @Post('kb') createArticle(@CurrentUser() u: AuthUser, @Body() b: D.KbDto) { return this.kb.create(u, b); }
  @Get('kb') articles(@CurrentUser() u: AuthUser, @Query('language') l?: string) { return this.kb.list(u, l); }
  @Patch('kb/:id') updateArticle(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.KbUpdateDto) { return this.kb.update(u, id, b); }
  @Post('calls') call(@CurrentUser() u: AuthUser, @Body() b: D.CallDto) { return this.calls.logCall(u, b); }
  @Get('calls') callList(@CurrentUser() u: AuthUser) { return this.calls.listCalls(u); }
  @Post('callbacks') callback(@CurrentUser() u: AuthUser, @Body() b: D.CallbackDto) { return this.calls.requestCallback(u, b); }
  @Get('callbacks') callbacks(@CurrentUser() u: AuthUser, @Query('mine') mine?: string) { return this.calls.openCallbacks(u, mine === 'true'); }
  @Post('callbacks/:id/done') @HttpCode(200) done(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CompleteCallbackDto) { return this.calls.completeCallback(u, id, b.notes); }
}
