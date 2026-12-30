import { Controller, Get, Headers, Inject, NotFoundException, Res } from '@nestjs/common';
import { Public } from './common/auth.guard';
import { Db, DB } from './db/db';
import { render, tokenMatches } from './common/metrics';

/** For a monitoring system (Prometheus, Grafana Agent, Uptime Kuma...). Not a user route: no session, a separate secret token. */
@Controller('v1')
export class MetricsController {
  constructor(@Inject(DB) private readonly db: Db) {}
  @Public() @Get('metrics')
  async metrics(@Headers('authorization') auth: string | undefined, @Res() res: any) {
    if (!tokenMatches(auth, process.env.METRICS_TOKEN)) throw new NotFoundException({ code: 'not_found' });   // looks like nothing is there
    const one = async (sql: string) => { try { return Number((await this.db.query(sql)).rows[0]?.n ?? 0); } catch { return null; } };
    const pool = this.db.poolStats?.() ?? null;
    const body = await render(async () => ({
      msb_db_pool_connections: { help: 'Database connections open in this server.', value: pool ? pool.total : null },
      msb_db_pool_idle: { help: 'Open database connections not in use.', value: pool ? pool.idle : null },
      msb_db_pool_waiting: { help: 'Requests waiting for a free database connection (above 0 for long: raise DB_POOL_MAX or find slow queries).', value: pool ? pool.waiting : null },
      msb_db_up: { help: '1 when the database answers.', value: (await one('select 1 as n')) === 1 ? 1 : 0 },
      msb_finance_outbox_blocked: { help: 'Accounting events that could not be posted.', value: await one(`select count(*)::int as n from finance_outbox where status='blocked'`) },
      msb_finance_outbox_pending: { help: 'Accounting events waiting to be posted.', value: await one(`select count(*)::int as n from finance_outbox where status='pending'`) },
      msb_jobs_failing: { help: 'Enabled scheduled jobs whose last run failed.', value: await one(`select count(*)::int as n from scheduled_jobs where enabled and consecutive_failures > 0`) },
      msb_orders_waiting_merchant: { help: 'Orders waiting more than 15 minutes for the merchant.', value: await one(`select count(*)::int as n from orders where status='pending' and created_at < now() - interval '15 minutes'`) },
      msb_push_unsent: { help: 'Notifications not yet pushed (when push is on).', value: await one(`select count(*)::int as n from notifications where pushed_at is null and created_at > now() - interval '1 hour'`) },
    }));
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8'); res.send(body);
  }
}
