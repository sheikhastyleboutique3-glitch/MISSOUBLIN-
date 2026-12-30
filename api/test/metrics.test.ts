import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, PW } from './helpers';
import { record, render, resetMetricsForTests, tokenMatches } from '../src/common/metrics';

let t: Awaited<ReturnType<typeof setup>>; const TOKEN = 'metrics-token-0123456789-abcdef';
const http = () => request(t.app.getHttpServer());
beforeAll(async () => { process.env.METRICS_TOKEN = TOKEN; t = await setup(); resetMetricsForTests(); });
afterAll(async () => { delete process.env.METRICS_TOKEN; await t.app.close(); });

describe('monitoring metrics (gap 9)', () => {
  it('is invisible without the token, and with a wrong one', async () => {
    expect((await http().get('/v1/metrics')).status).toBe(404);
    expect((await http().get('/v1/metrics').set('Authorization', 'Bearer wrong')).status).toBe(404);
    const tok = (await http().post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken;
    expect((await http().get('/v1/metrics').set('Authorization', `Bearer ${tok}`)).status).toBe(404);    // a user session is not the monitoring token
    expect(tokenMatches(undefined, undefined)).toBe(false); expect(tokenMatches('Bearer x', '')).toBe(false);
  });
  it('counts requests by route pattern (never real ids) and status, with durations, server errors and business gauges', async () => {
    await http().get('/v1/readyz'); await http().get('/v1/readyz');
    await http().get('/v1/files/00000000-0000-4000-8000-000000000001/content');   // 401, route with an id
    const r = await http().get('/v1/metrics').set('Authorization', `Bearer ${TOKEN}`);
    expect(r.status).toBe(200); expect(r.headers['content-type']).toMatch(/^text\/plain; version=0\.0\.4/);
    expect(r.text).toMatch(/msb_http_requests_total\{method="GET",route="\/v1\/readyz",status="200"\} 2/);
    expect(r.text).toMatch(/route="\/v1\/files\/:id\/content",status="401"\} 1/); expect(r.text).not.toContain('00000000-0000-4000-8000-000000000001');
    expect(r.text).toMatch(/msb_http_request_duration_seconds_count\{method="GET",route="\/v1\/readyz"\} 2/);
    for (const g of ['msb_db_up 1', 'msb_finance_outbox_blocked 0', 'msb_jobs_failing 0', 'msb_orders_waiting_merchant 0', 'msb_http_server_errors_total 0']) expect(r.text).toContain(g);
  });
  it('the histogram buckets are cumulative and labels are escaped', async () => {
    resetMetricsForTests(); record('GET', '/x"y', 500, 0.3); record('GET', '/x"y', 200, 0.01);
    const txt = await render();
    expect(txt).toContain('route="/x\\"y",le="0.025"} 1'); expect(txt).toContain('route="/x\\"y",le="0.5"} 2'); expect(txt).toContain('le="+Inf"} 2'); expect(txt).toContain('msb_http_server_errors_total 1');
  });
});
