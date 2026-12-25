import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PgDb } from './db/db';
import { migrate } from './db/migrate';
import { syncPermissions } from './modules/identity/bootstrap';
import { configureApp } from './setup';
import { JobsService } from './modules/workflow/jobs.service';

async function main() {
  const url = process.env.DATABASE_URL;
  const secret = process.env.JWT_SECRET;
  if (!url) throw new Error('DATABASE_URL is required');
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET (>= 32 chars) is required');
  const enc = process.env.DATA_ENC_KEY;
  if (!enc || enc.length < 32) throw new Error('DATA_ENC_KEY (>= 32 chars) is required');
  const db = PgDb.fromUrl(url);
  await migrate(db);
  await syncPermissions(db);
  const app = configureApp(await NestFactory.create(AppModule.register(db, secret, enc)));
  if (process.env.TRUST_PROXY) (app.getHttpAdapter().getInstance() as any).set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000));
  // Recurring jobs run only in the real server process, and can be switched off with SCHEDULER=off (for example on a read-only replica).
  if (process.env.SCHEDULER !== 'off') app.get(JobsService).start();
}
main().catch(e => { console.error(e.message); process.exit(1); });
