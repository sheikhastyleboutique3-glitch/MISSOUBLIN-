import { INestApplication, ValidationPipe } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { raw } = require('express');
/** Uploads arrive as the file itself (application/octet-stream), up to 5 MB, on /v1/files only. */
export const UPLOAD_LIMIT = '5mb';
export function configureApp(app: INestApplication) {
  app.use('/v1/files', raw({ type: 'application/octet-stream', limit: UPLOAD_LIMIT }));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  return app;
}
