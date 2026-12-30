import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { fromAcceptLanguage, hasKey, t } from '../i18n/i18n';

/** Uniform error body { statusCode, code, message }. The message is localized to the user's own language. */
@Catch()
export class I18nExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');
  catch(e: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp(); const req = ctx.getRequest(); const res = ctx.getResponse();
    const lang = req.user?.language ?? fromAcceptLanguage(req.headers?.['accept-language']);
    // An oversized upload is refused by the body parser before any handler runs. NestJS 11 passes the raw parser error;
    // NestJS 12 wraps it as an HTTP 413. Either way the client gets the same localized answer.
    if ((e as any)?.type === 'entity.too.large' || (e instanceof HttpException && e.getStatus() === 413 && !(e.getResponse() as any)?.code))
      return res.status(413).json({ statusCode: 413, code: 'file_too_large', message: t('error.file_too_large', lang) });
    if (e instanceof HttpException) {
      const status = e.getStatus(); const r = e.getResponse() as any;
      const code: string = typeof r === 'object' && r?.code ? r.code : `http_${status}`;
      const message = hasKey(`error.${code}`) ? t(`error.${code}`, lang) : (Array.isArray(r?.message) ? r.message.join('; ') : r?.message ?? e.message);
      // Extra facts a client needs (amounts, lists of problems) travel in `details`; the localized `message` stays human-readable.
      const { code: _c, message: _m, statusCode: _s, ...rest } = typeof r === 'object' && r ? r : ({} as Record<string, unknown>); void _c; void _m; void _s;
      return res.status(status).json({ statusCode: status, code, message, ...(Object.keys(rest).length ? { details: rest } : {}), ...(r?.permission ? { permission: r.permission } : {}) });
    }
    this.log.error((e as Error)?.stack ?? String(e));
    res.status(500).json({ statusCode: 500, code: 'internal_error', message: t('error.internal_error', lang) });
  }
}
