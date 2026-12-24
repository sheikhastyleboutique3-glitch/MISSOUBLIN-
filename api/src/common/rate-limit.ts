import { CanActivate, ExecutionContext, HttpException, Injectable, Inject, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export interface RateRule { limit: number; windowMs: number }
export type RateConfig = Record<string, RateRule>;
export const DEFAULT_RATES: RateConfig = { default: { limit: 300, windowMs: 60_000 }, auth: { limit: 10, windowMs: 60_000 } };
export const RateLimit = (bucket: string) => SetMetadata('rate_bucket', bucket);

/**
 * Fixed-window counter per client IP and bucket, held in process memory.
 * Limit: with several API instances each keeps its own counters; move to Redis when scaling out.
 * Behind a reverse proxy set TRUST_PROXY so req.ip is the real client.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private hits = new Map<string, { count: number; reset: number }>();
  constructor(private readonly reflector: Reflector, @Inject('RATE_CONFIG') private readonly cfg: RateConfig) {}

  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest(); const res = ctx.switchToHttp().getResponse();
    const bucket = this.reflector.getAllAndOverride<string>('rate_bucket', [ctx.getHandler(), ctx.getClass()]) ?? 'default';
    const rule = this.cfg[bucket] ?? this.cfg.default;
    const now = Date.now(); const key = `${bucket}|${req.ip}`;
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
    let h = this.hits.get(key);
    if (!h || h.reset <= now) { h = { count: 0, reset: now + rule.windowMs }; this.hits.set(key, h); }
    h.count++;
    if (h.count > rule.limit) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      throw new HttpException({ code: 'rate_limited' }, 429);
    }
    return true;
  }
}
