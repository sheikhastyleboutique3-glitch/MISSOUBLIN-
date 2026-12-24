import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PgDb } from './db/db';
import { migrate } from './db/migrate';
import { syncPermissions } from './modules/identity/bootstrap';
import { configureApp } from './setup';

async function main() {
  const url = process.env.DATABASE_URL;
  const secret = process.env.JWT_SECRET;
  if (!url) throw new Error('DATABASE_URL is required');
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET (>= 32 chars) is required');
  const db = PgDb.fromUrl(url);
  await migrate(db);
  await syncPermissions(db);
  const app = configureApp(await NestFactory.create(AppModule.register(db, secret)));
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000));
}
main().catch(e => { console.error(e.message); process.exit(1); });
