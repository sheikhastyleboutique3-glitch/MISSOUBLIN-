import { CanActivate, ExecutionContext, HttpException, Injectable, Inject, SetMetadata } from '@nestjs/common';
import { Db } from '../db/db';
import { Reflector } from '@nestjs/core';

export interface RateRule { limit: number; windowMs: number }
export type RateConfig = Record<string, RateRule>;
export const DEFAULT_RATES: RateConfig = { default: { limit: 300, windowMs: 60_000 }, auth: { limit: 10, windowMs: 60_000 } };
export const RateLimit = (bucket: string) => SetMetadata('rate_bucket', bucket);

/** Requests per minute per client address, from RATE_LIMIT_PER_MINUTE (default 300) and RATE_LIMIT_AUTH_PER_MINUTE (sign-in and sign-up, default 10). */
export function ratesFromEnv(env: Record<string, string | undefined>): RateConfig {
  const n = (name: string, def: number, max: number) => { const v = env[name]; if (v === undefined || v === '') return def;
    const x = Number(v); if (!Number.isInteger(x) || x < 1 || x > max) throw new Error(`${name} must be a whole number from 1 to ${max}`); return x; };
  return { default: { limit: n('RATE_LIMIT_PER_MINUTE', DEFAULT_RATES.default.limit, 1_000_000), windowMs: 60_000 }, auth: { limit: n('RATE_LIMIT_AUTH_PER_MINUTE', DEFAULT_RATES.auth.limit, 1000), windowMs: 60_000 } };
}

/** Where the counters live. Memory: one server. PostgreSQL: several servers share them. */
export interface RateStore { hit(key: string, windowMs: number): Promise<{ count: number; resetMs: number }> }
export const RATE_STORE = Symbol('RATE_STORE');

export class MemoryRateStore implements RateStore {
  private hits = new Map<string, { count: number; reset: number }>();
  async hit(key: string, windowMs: number) {
    const now = Date.now();
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
    let h = this.hits.get(key);
    if (!h || h.reset <= now) { h = { count: 0, reset: now + windowMs }; this.hits.set(key, h); }
    h.count++;
    return { count: h.count, resetMs: h.reset - now };
  }
}

/** One atomic statement per request: parallel requests from several servers cannot all read the same count. The database clock decides the window. */
export class PgRateStore implements RateStore {
  constructor(private readonly db: Db) {}
  async hit(key: string, windowMs: number) {
    if (Math.random() < 0.01) this.db.query('delete from rate_hits where reset_at < now()').catch(() => {});   // housekeeping, never blocks a request
    const r = (await this.db.query<{ count: number; ms: number }>(
      `insert into rate_hits(key, reset_at, count) values ($1, now() + ($2 * interval '1 millisecond'), 1)
       on conflict (key) do update set
         count = case when rate_hits.reset_at <= now() then 1 else rate_hits.count + 1 end,
         reset_at = case when rate_hits.reset_at <= now() then excluded.reset_at else rate_hits.reset_at end
       returning count, greatest(0, extract(epoch from (reset_at - now())) * 1000)::float8 as ms`, [key, windowMs])).rows[0];
    return { count: r.count, resetMs: r.ms };
  }
}

/** RATE_LIMIT_STORE=postgres when more than one API server runs; otherwise memory (the default). */
export function rateStoreFromEnv(env: Record<string, string | undefined>, db: Db): RateStore {
  const v = (env.RATE_LIMIT_STORE ?? 'memory').trim();
  if (v === '' || v === 'memory') return new MemoryRateStore();
  if (v === 'postgres') return new PgRateStore(db);
  throw new Error(`RATE_LIMIT_STORE "${v}" is not supported (use "memory" or "postgres")`);
}

/**
 * Fixed-window counter per client IP and bucket. Behind a reverse proxy set TRUST_PROXY so req.ip is the real client.
 * If the shared store cannot be reached, the request is allowed (logged once): an outage of the counter must not lock everyone out.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private warned = false;
  constructor(private readonly reflector: Reflector, @Inject('RATE_CONFIG') private readonly cfg: RateConfig, @Inject(RATE_STORE) private readonly store: RateStore) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest(); const res = ctx.switchToHttp().getResponse();
    const bucket = this.reflector.getAllAndOverride<string>('rate_bucket', [ctx.getHandler(), ctx.getClass()]) ?? 'default';
    const rule = this.cfg[bucket] ?? this.cfg.default;
    let h: { count: number; resetMs: number };
    try { h = await this.store.hit(`${bucket}|${req.ip}`, rule.windowMs); }
    catch (e: any) { if (!this.warned) { this.warned = true; console.error('rate limit store unavailable, requests are not counted:', e?.message); } return true; }
    this.warned = false;
    if (h.count > rule.limit) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(h.resetMs / 1000))));
      throw new HttpException({ code: 'rate_limited' }, 429);
    }
    return true;
  }
}
