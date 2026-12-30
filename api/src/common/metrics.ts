import { timingSafeEqual } from 'crypto';

/**
 * Minimal Prometheus metrics, no packages. Counts requests by route pattern and status, measures their duration,
 * and counts server errors. Read at GET /v1/metrics with `Authorization: Bearer <METRICS_TOKEN>`; without the token
 * set, the endpoint does not exist (404). Route patterns (/v1/orders/:id), never real ids, so no personal data leaks into metrics.
 */
const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const requests = new Map<string, number>(); const durations = new Map<string, { b: number[]; sum: number; n: number }>();
let errors = 0; const started = Date.now();
const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');

export function record(method: string, route: string, status: number, seconds: number) {
  const k = `${method}|${route}|${status}`; requests.set(k, (requests.get(k) ?? 0) + 1);
  const dk = `${method}|${route}`; const d = durations.get(dk) ?? { b: BUCKETS.map(() => 0), sum: 0, n: 0 };
  BUCKETS.forEach((le, i) => { if (seconds <= le) d.b[i]++; }); d.sum += seconds; d.n++; durations.set(dk, d);
  if (status >= 500) errors++;
}

export function metricsMiddleware(req: any, res: any, next: () => void) {
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const route = req.route?.path ? String(req.baseUrl ?? '') + String(req.route.path) : (String(req.path ?? '').startsWith('/v1/') ? 'unmatched' : 'other');
    record(String(req.method), route, res.statusCode, Number(process.hrtime.bigint() - t0) / 1e9);
  });
  next();
}

/** Extra gauges read at scrape time (pending accounting events, failing jobs, unsent push...). */
export type Gauges = () => Promise<Record<string, { help: string; value: number | null }>>;

export async function render(gauges?: Gauges): Promise<string> {
  const out: string[] = [];
  out.push('# HELP msb_http_requests_total HTTP requests by method, route pattern and status.', '# TYPE msb_http_requests_total counter');
  for (const [k, v] of [...requests].sort()) { const [m, r, s] = k.split('|'); out.push(`msb_http_requests_total{method="${esc(m)}",route="${esc(r)}",status="${s}"} ${v}`); }
  out.push('# HELP msb_http_request_duration_seconds Time to answer, by method and route pattern.', '# TYPE msb_http_request_duration_seconds histogram');
  for (const [k, d] of [...durations].sort()) {
    const [m, r] = k.split('|'); const l = `method="${esc(m)}",route="${esc(r)}"`;
    BUCKETS.forEach((le, i) => out.push(`msb_http_request_duration_seconds_bucket{${l},le="${le}"} ${d.b[i]}`));
    out.push(`msb_http_request_duration_seconds_bucket{${l},le="+Inf"} ${d.n}`, `msb_http_request_duration_seconds_sum{${l}} ${d.sum}`, `msb_http_request_duration_seconds_count{${l}} ${d.n}`);
  }
  out.push('# HELP msb_http_server_errors_total Answers with status 500 or more.', '# TYPE msb_http_server_errors_total counter', `msb_http_server_errors_total ${errors}`);
  out.push('# HELP msb_process_uptime_seconds Seconds since this server started.', '# TYPE msb_process_uptime_seconds gauge', `msb_process_uptime_seconds ${Math.round((Date.now() - started) / 1000)}`);
  out.push('# HELP msb_process_resident_memory_bytes Memory used by this server.', '# TYPE msb_process_resident_memory_bytes gauge', `msb_process_resident_memory_bytes ${process.memoryUsage().rss}`);
  if (gauges) for (const [name, g] of Object.entries(await gauges())) if (g.value !== null) out.push(`# HELP ${name} ${g.help}`, `# TYPE ${name} gauge`, `${name} ${g.value}`);
  return out.join('\n') + '\n';
}

export function tokenMatches(header: string | undefined, token: string | undefined): boolean {
  if (!token) return false;
  const got = Buffer.from(String(header ?? '').replace(/^Bearer /, '')); const want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}
export function resetMetricsForTests() { requests.clear(); durations.clear(); errors = 0; }
