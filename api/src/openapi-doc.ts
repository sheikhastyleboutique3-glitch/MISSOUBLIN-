import { readFileSync } from 'fs';
import { join } from 'path';
import { buildOpenApi } from './openapi';

let controllers: Function[] = []; let cached: object | null = null;
/** Called by AppModule.register with its controller list (avoids a circular import). */
export function useControllersForOpenApi(list: Function[]) { controllers = list; cached = null; }
/** Built once per process, on first request. */
export function openApiDoc() {
  if (!cached) cached = buildOpenApi(controllers, JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')).version);
  return cached;
}
