import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { CurrentUser, Public } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { FilesService } from './modules/files/files.service';
import * as D from './api.dto';

/** Sends a stored file. Never rendered as a page: a strict policy, no sniffing, and PDFs are downloaded rather than opened in place. */
function send(res: any, f: { data: Buffer; mime: string; filename: string }, cache: string) {
  res.set({
    'Content-Type': f.mime, 'Content-Length': String(f.data.length), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': cache,
    'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Disposition': `${f.mime === 'application/pdf' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
  });
  res.end(f.data);
}

@Controller('v1')
export class FilesController {
  constructor(private files: FilesService) {}
  /** Body: the file itself, Content-Type application/octet-stream (up to 5 MB). What it is comes from its first bytes, not from this header. */
  @Post('files') upload(@CurrentUser() u: AuthUser, @Query('purpose') purpose: string, @Query('entityId') entityId: string, @Query('label') label: string, @Query('name') name: string, @Req() req: any) {
    return this.files.upload(u, { purpose, entityId, label, name }, req.body);
  }
  @Get('files') list(@CurrentUser() u: AuthUser, @Query('purpose') purpose: string, @Query('entityId') entityId: string) { return this.files.list(u, purpose, entityId); }
  @Get('files/:id/content') async content(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: any) { send(res, await this.files.content(u, id), 'private, no-store'); }
  @Post('files/:id/retire') @HttpCode(200) retire(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.files.retire(u, id, b.reason); }
  @Public() @Get('public/images/:id') async image(@Param('id', ParseUUIDPipe) id: string, @Res() res: any) { send(res, await this.files.publicImage(id), 'public, max-age=86400'); }
}
