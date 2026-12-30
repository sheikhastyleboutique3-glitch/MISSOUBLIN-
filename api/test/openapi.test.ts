import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ModulesContainer } from '@nestjs/core';
import { setup, PW } from './helpers';
import { CONTROLLERS } from '../src/app.module';
import { buildOpenApi } from '../src/openapi';

let t: Awaited<ReturnType<typeof setup>>; let doc: any;
beforeAll(async () => { t = await setup(); doc = buildOpenApi(CONTROLLERS, '0.0.0'); });
afterAll(async () => { await t.app.close(); });

describe('OpenAPI description (gap 20)', () => {
  it('lists every route the running application has, with its method', async () => {
    const live = new Set<string>();
    for (const mod of t.app.get(ModulesContainer).values()) for (const w of mod.controllers.values()) {
      const cls: any = w.metatype; const base = String(Reflect.getMetadata('path', cls) ?? '');
      for (const n of Object.getOwnPropertyNames(cls.prototype)) { const h = cls.prototype[n]; const m = Reflect.getMetadata('method', h); if (m === undefined) continue;
        live.add(`${['get', 'post', 'put', 'delete', 'patch'][m]} ${('/' + base + '/' + String(Reflect.getMetadata('path', h) ?? '')).replace(/\/+/g, '/').replace(/\/$/, '').replace(/:([A-Za-z]+)/g, '{$1}')}`); }
    }
    const documented = new Set(Object.entries<any>(doc.paths).flatMap(([p, ops]) => Object.keys(ops).map(m => `${m} ${p}`)));
    expect(live.size).toBeGreaterThan(300); expect([...live].filter(x => !documented.has(x))).toEqual([]); expect([...documented].filter(x => !live.has(x))).toEqual([]);
  });
  it('marks public routes, account types, path parameters and request bodies from the validation rules', () => {
    expect(doc.paths['/v1/auth/login'].post.security).toEqual([]); expect(doc.paths['/v1/admin/insights'].get.security).toBeUndefined();
    expect(doc.paths['/v1/merchant/insights'].get['x-account-types']).toEqual(['merchant']);
    const reg = doc.components.schemas[doc.paths['/v1/shop/register'].post.requestBody.content['application/json'].schema.$ref.split('/').pop()];
    expect(reg).toMatchObject({ type: 'object', additionalProperties: false }); expect(reg.required).toEqual(expect.arrayContaining(['phone', 'fullName', 'password']));
    expect(reg.required).not.toContain('language');
    const ask = doc.components.schemas.InsightAskDto; expect(ask.properties.question).toEqual({ type: 'string', minLength: 3, maxLength: 300 });
    const tr = doc.paths['/v1/merchant/orders/{id}/transition'].post; expect(tr.parameters.find((p: any) => p.name === 'id')).toMatchObject({ in: 'path', required: true, schema: { format: 'uuid' } });
    const dd = doc.components.schemas.DriverDecisionDto.properties; expect(dd.status.enum).toEqual(['approved', 'rejected', 'suspended']); expect(dd.zoneId.format).toBe('uuid'); expect(dd.maxActive).toMatchObject({ type: 'integer', minimum: 1, maximum: 20 });
    expect(doc.paths['/v1/files'].post.requestBody.content).toHaveProperty(['application/octet-stream']);
    expect(doc.components.schemas.CategoryDto.properties.names.$ref).toBe('#/components/schemas/Names');
  });
  it('is served to signed-in users only', async () => {
    expect((await request(t.app.getHttpServer()).get('/v1/openapi.json')).status).toBe(401);
    const tok = (await request(t.app.getHttpServer()).post('/v1/auth/login').send({ identifier: 'ceo@test.dz', password: PW })).body.accessToken;
    const r = await request(t.app.getHttpServer()).get('/v1/openapi.json').set('Authorization', `Bearer ${tok}`);
    expect(r.status).toBe(200); expect(r.body.openapi).toBe('3.1.0'); expect(Object.keys(r.body.paths).length).toBe(Object.keys(doc.paths).length);
  });
});
