import 'reflect-metadata';
import { getMetadataStorage } from 'class-validator';
import { RequestMethod } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';

/**
 * Builds an OpenAPI 3.1 description of the API from the code itself: controllers and routes (Nest metadata) and
 * request bodies (the class-validator rules on each DTO). Generated, never written by hand, so it cannot drift from the code;
 * CI checks that docs/openapi.json matches. Responses are described as JSON without a schema: the services return plain rows.
 */
const METHOD: Record<number, string> = { [RequestMethod.GET]: 'get', [RequestMethod.POST]: 'post', [RequestMethod.PUT]: 'put', [RequestMethod.PATCH]: 'patch', [RequestMethod.DELETE]: 'delete' };
type Schema = Record<string, any>;

function propSchema(rules: { name: string; constraints: any[]; each: boolean }[], nested?: string): Schema {
  let s: Schema = {};
  const has = (n: string) => rules.find(r => r.name === n);
  if (has('isUuid')) s = { type: 'string', format: 'uuid' };
  else if (has('isEmail')) s = { type: 'string', format: 'email' };
  else if (has('isInt')) s = { type: 'integer' };
  else if (has('isNumber')) s = { type: 'number' };
  else if (has('isBoolean')) s = { type: 'boolean' };
  else if (has('isString') || has('matches')) s = { type: 'string' };
  else if (has('isObject')) s = { type: 'object' };
  const isIn = has('isIn'); if (isIn) s.enum = isIn.constraints[0];
  const m = has('matches'); if (m) s.pattern = String(m.constraints[0]).replace(/^\/|\/[a-z]*$/g, '');
  for (const [rule, key] of [['minLength', 'minLength'], ['maxLength', 'maxLength'], ['min', 'minimum'], ['max', 'maximum']] as const) { const r = has(rule); if (r) s[key] = r.constraints[0]; }
  if (nested) s = { $ref: `#/components/schemas/${nested}` };
  const each = rules.some(r => r.each) || has('isArray') || has('arrayMaxSize');
  if (each) { const a: Schema = { type: 'array', items: s }; const mx = has('arrayMaxSize'); if (mx) a.maxItems = mx.constraints[0]; return a; }
  return s;
}

function dtoSchema(cls: Function, components: Record<string, Schema>): string {
  const name = cls.name; if (components[name]) return name;
  components[name] = { type: 'object' };
  const metas = getMetadataStorage().getTargetValidationMetadatas(cls, '', true, false);
  const by = new Map<string, any[]>();
  for (const m of metas) { if (!by.has(m.propertyName)) by.set(m.propertyName, []); by.get(m.propertyName)!.push(m); }
  const properties: Record<string, Schema> = {}; const required: string[] = [];
  for (const [prop, ms] of by) {
    const rules = ms.map(m => ({ name: m.name ?? getMetadataStorage().getTargetValidatorConstraints(m.constraintCls)[0]?.name ?? m.type, constraints: m.constraints ?? [], each: !!m.each }));
    const nestedMeta = ms.find(m => m.type === 'nestedValidation');
    let nested: string | undefined;
    if (nestedMeta) { const t = Reflect.getMetadata('design:type', cls.prototype, prop); if (t && t !== Array && t !== Object) nested = dtoSchema(t, components); }
    properties[prop] = propSchema(rules, nested);
    if (!ms.some(m => m.type === 'conditionalValidation')) required.push(prop);
  }
  components[name] = { type: 'object', additionalProperties: false, properties, ...(required.length ? { required: required.sort() } : {}) };
  return name;
}

export function buildOpenApi(controllers: Function[], version: string) {
  const paths: Record<string, Record<string, any>> = {}; const components: Record<string, Schema> = {};
  for (const cls of controllers) {
    const base = String(Reflect.getMetadata('path', cls) ?? ''); const clsPublic = !!Reflect.getMetadata('public', cls);
    const clsTypes: string[] | undefined = Reflect.getMetadata('user_types', cls);
    for (const name of Object.getOwnPropertyNames(cls.prototype).sort()) {
      const h = (cls.prototype as any)[name]; const m = Reflect.getMetadata('method', h); if (m === undefined || !METHOD[m]) continue;
      const sub = String(Reflect.getMetadata('path', h) ?? '');
      const raw = ('/' + base + '/' + sub).replace(/\/+/g, '/').replace(/\/$/, '');
      const path = raw.replace(/:([A-Za-z]+)/g, '{$1}');
      const isPublic = clsPublic || !!Reflect.getMetadata('public', h);
      const types: string[] | undefined = Reflect.getMetadata('user_types', h) ?? clsTypes;
      const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, cls, name) ?? {};
      const ptypes: any[] = Reflect.getMetadata('design:paramtypes', cls.prototype, name) ?? [];
      const parameters: any[] = []; let body: string | undefined;
      for (const [key, a] of Object.entries<any>(args)) {
        const kind = Number(key.split(':')[0]); const t = ptypes[a.index];
        if (kind === RouteParamtypes.PARAM && a.data) parameters.push({ name: a.data, in: 'path', required: true, schema: { type: 'string', ...(a.pipes?.some((p: any) => /UUID/i.test(p?.name ?? p?.constructor?.name ?? '')) ? { format: 'uuid' } : {}) } });
        else if (kind === RouteParamtypes.QUERY) {
          if (a.data) parameters.push({ name: a.data, in: 'query', required: false, schema: { type: 'string' } });
          else if (t && t !== Object) { const s = components[dtoSchema(t, components)]; for (const [p, ps] of Object.entries<any>(s.properties ?? {})) parameters.push({ name: p, in: 'query', required: (s.required ?? []).includes(p), schema: ps }); }
        } else if (kind === RouteParamtypes.HEADERS && a.data && /idempotency/i.test(a.data)) parameters.push({ name: a.data, in: 'header', required: true, schema: { type: 'string' } });
        else if (kind === RouteParamtypes.BODY && t && t !== Object && t !== Buffer) body = dtoSchema(t, components);
      }
      for (const v of raw.match(/:([A-Za-z]+)/g) ?? []) { const n = v.slice(1); if (!parameters.some(p => p.in === 'path' && p.name === n)) parameters.push({ name: n, in: 'path', required: true, schema: { type: 'string' } }); }
      const op: any = {
        operationId: `${cls.name}.${name}`, tags: [base.replace(/^v1\/?/, '').split('/').slice(0, 2).join('/') || 'core'],
        ...(isPublic ? { security: [] } : {}),
        ...(types ? { 'x-account-types': types } : {}),
        ...(parameters.length ? { parameters: parameters.sort((a, b) => (a.in + a.name).localeCompare(b.in + b.name)) } : {}),
        ...(body ? { requestBody: { required: true, content: { 'application/json': { schema: { $ref: `#/components/schemas/${body}` } } } } } : {}),
        responses: { default: { description: 'JSON. Errors are { statusCode, code, message } with the message in the reader\'s language.' } },
      };
      if (path === '/v1/files' && METHOD[m] === 'post') op.requestBody = { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } };
      (paths[path] ??= {})[METHOD[m]] = op;
    }
  }
  const sorted = Object.fromEntries(Object.keys(paths).sort().map(k => [k, paths[k]]));
  return {
    openapi: '3.1.0',
    info: { title: 'MISSOUBLIN API', version, description: 'Generated from the code. Every route needs a bearer access token unless it says "security: []". "x-account-types" lists the account types allowed (staff, customer, merchant, driver); inside staff, each action also checks a named permission and scope on the server. Long lists are paged: send the header X-Page: 2 (pages start at 1); the answer has X-Has-More: true when another page follows.' },
    servers: [{ url: '/' }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }, schemas: Object.fromEntries(Object.keys(components).sort().map(k => [k, components[k]])) },
    paths: sorted,
  };
}
