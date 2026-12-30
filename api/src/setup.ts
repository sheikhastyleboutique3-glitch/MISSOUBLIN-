import { metricsMiddleware } from './common/metrics';
import { pagingMiddleware, PagingInterceptor } from './common/paging';
import { INestApplication, ValidationPipe } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { raw } = require('express');
/** Uploads arrive as the file itself (application/octet-stream), up to 5 MB, on /v1/files only. */
export const UPLOAD_LIMIT = '5mb';
/**
 * Safe defaults on every API answer, so the API is protected even when reached without the web container in front.
 * Answers are data, never pages: nothing may be framed, sniffed or kept in a shared cache. Routes may override (files do).
 */
export function securityHeaders(_req: any, res: any, next: () => void) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  next();
}
export function configureApp(app: INestApplication) {
  (app.getHttpAdapter().getInstance() as any).disable?.('x-powered-by');
  app.use(metricsMiddleware);
  app.use(securityHeaders);
  app.use(pagingMiddleware);
  app.useGlobalInterceptors(new PagingInterceptor());
  app.use('/v1/files', raw({ type: 'application/octet-stream', limit: UPLOAD_LIMIT }));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  return app;
}
