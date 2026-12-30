import { s3FromEnv, S3FileStore } from './modules/files/s3-store';
import { pushFromEnv, PushService } from './modules/notifications/push.service';
import { ratesFromEnv } from './common/rate-limit';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PgDb, poolFromEnv } from './db/db';
import { migrate } from './db/migrate';
import { syncPermissions } from './modules/identity/bootstrap';
import { configureApp } from './setup';
import { assertStrongSecret } from './common/secrets';
import { JobsService } from './modules/workflow/jobs.service';
import { smsFromEnv } from './modules/messaging/sms-from-env';
import { llmFromEnv } from './modules/insights/llm.port';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const secret = assertStrongSecret('JWT_SECRET', process.env.JWT_SECRET);
  const enc = assertStrongSecret('DATA_ENC_KEY', process.env.DATA_ENC_KEY);
  const sms = smsFromEnv(process.env);
  const llm = llmFromEnv(process.env);
  const push = pushFromEnv(process.env);
  const s3 = s3FromEnv(process.env);
  const pool = poolFromEnv(process.env);
  // With MIGRATION_DATABASE_URL the tables are migrated as their OWNER, and the server then runs as a restricted role (docs/operations.md).
  if (process.env.MIGRATION_DATABASE_URL) { const owner = PgDb.fromUrl(process.env.MIGRATION_DATABASE_URL); try { await migrate(owner); } finally { await owner.close(); } }
  const db = PgDb.fromUrl(url, pool);
  // Migrations get their own short-lived pool so a statement time limit for requests never cuts a long migration.
  if (!process.env.MIGRATION_DATABASE_URL) { const m = PgDb.fromUrl(url); try { await migrate(m); } finally { await m.close(); } }
  await syncPermissions(db);
  const app = configureApp(await NestFactory.create(AppModule.register(db, secret, enc, ratesFromEnv(process.env), sms, undefined, s3 ? new S3FileStore(s3) : undefined, llm, push)));
  if (process.env.TRUST_PROXY) (app.getHttpAdapter().getInstance() as any).set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000));
  // Recurring jobs run only in the real server process, and can be switched off with SCHEDULER=off (for example on a read-only replica).
  if (process.env.SCHEDULER !== 'off') { app.get(JobsService).start(); app.get(PushService).start(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
