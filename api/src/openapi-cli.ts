import { writeFileSync, readFileSync } from 'fs';
import { join } from 'path';
import { CONTROLLERS } from './app.module';
import { buildOpenApi } from './openapi';
// Writes docs/openapi.json from the code. With --check it only compares and fails if the file is out of date.
const version = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')).version;
const out = JSON.stringify(buildOpenApi(CONTROLLERS, version), null, 2) + '\n';
const file = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : join(__dirname, '..', '..', 'docs', 'openapi.json');
if (process.argv.includes('--check')) {
  let cur = ''; try { cur = readFileSync(file, 'utf8'); } catch { /* missing */ }
  if (cur !== out) { console.error(`${file} is out of date: run "npm run openapi" and commit it`); process.exit(1); }
  console.log('openapi.json is up to date');
} else { writeFileSync(file, out); console.log(`wrote ${file}`); }
