import { AsyncLocalStorage } from 'async_hooks';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs';

/**
 * Paging for long lists, without changing any list's shape.
 * - The client asks for a page with the header `X-Page: 2` (1 is the first page). A header, not a query parameter,
 *   so no filter or validation rule is disturbed.
 * - Each list keeps its page size (the cap it always had). The query asks for one row more than the page size;
 *   if that extra row exists, the answer carries `X-Has-More: true` and the extra row is dropped.
 * - Without the header nothing changes: page 1, same rows as before.
 */
interface PageState { page: number; size?: number }
const als = new AsyncLocalStorage<PageState>();
export const MAX_PAGE = 10000;

export function pagingMiddleware(req: any, _res: any, next: () => void) {
  const raw = req.headers?.['x-page'];
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  als.run({ page: Number.isInteger(n) && n >= 1 && n <= MAX_PAGE ? n : 1 }, next);
}

/** SQL for "this page of a list whose page size is `size`". Only integers ever reach the SQL text. */
export function pageSql(size: number): string {
  if (!Number.isInteger(size) || size < 1 || size > 5000) throw new Error('invalid page size');
  const s = als.getStore();
  if (!s) return `limit ${size}`;                 // outside a request (jobs, scripts): exactly as before
  s.size = size;
  return `limit ${size + 1} offset ${(s.page - 1) * size}`;
}

@Injectable()
export class PagingInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const res = ctx.switchToHttp().getResponse();
    return next.handle().pipe(map(body => {
      const s = als.getStore();
      if (!s?.size || !Array.isArray(body)) return body;
      const more = body.length > s.size;
      res.setHeader('X-Page', String(s.page)); res.setHeader('X-Has-More', more ? 'true' : 'false');
      return more ? body.slice(0, s.size) : body;
    }));
  }
}
