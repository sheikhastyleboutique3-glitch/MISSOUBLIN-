import { createHash, createHmac } from 'crypto';
import { FileStore } from './file-store';

/**
 * Files in S3-compatible object storage (AWS S3, Cloudflare R2, Backblaze B2, Scaleway, OVH, MinIO...), for several API servers
 * or when the server disk should not hold the files. Signed with AWS Signature Version 4, no packages. Files are already encrypted
 * by the server before they get here (DATA_ENC_KEY): the storage provider only ever sees ciphertext.
 */
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const hmac = (k: Buffer | string, d: string) => createHmac('sha256', k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export interface S3Config { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string; pathStyle: boolean; fetchImpl?: typeof fetch }

/** Signs one request (AWS SigV4, service s3). Returns the headers to send. Exported for the test against the AWS worked example. */
export function signS3(o: { method: string; host: string; path: string; query?: string; headers: Record<string, string>; payloadHash: string; region: string; accessKeyId: string; secretAccessKey: string; amzDate: string }) {
  const date = o.amzDate.slice(0, 8);
  const h: Record<string, string> = { ...Object.fromEntries(Object.entries(o.headers).map(([k, v]) => [k.toLowerCase(), v.trim()])), host: o.host, 'x-amz-content-sha256': o.payloadHash, 'x-amz-date': o.amzDate };
  const names = Object.keys(h).sort();
  const canonical = [o.method, o.path, o.query ?? '', names.map(n => `${n}:${h[n]}\n`).join(''), names.join(';'), o.payloadHash].join('\n');
  const scope = `${date}/${o.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', o.amzDate, scope, sha(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${o.secretAccessKey}`, date), o.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${o.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

export class S3FileStore implements FileStore {
  private readonly base: URL;
  constructor(private readonly c: S3Config) { this.base = new URL(c.endpoint); }
  private target(key: string) {
    if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(key)) throw new Error('invalid storage key');
    const host = this.c.pathStyle ? this.base.host : `${this.c.bucket}.${this.base.host}`;
    const path = (this.c.pathStyle ? `/${enc(this.c.bucket)}/` : '/') + key.split('/').map(enc).join('/');
    return { host, path, url: `${this.base.protocol}//${host}${path}` };
  }
  private async send(method: 'PUT' | 'GET', key: string, body?: Buffer) {
    const t = this.target(key); const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const extra: Record<string, string> = body ? { 'content-type': 'application/octet-stream', 'content-length': String(body.length) } : {};
    const headers = signS3({ method, host: t.host, path: t.path, headers: extra, payloadHash: sha(body ?? ''), region: this.c.region, accessKeyId: this.c.accessKeyId, secretAccessKey: this.c.secretAccessKey, amzDate });
    delete (headers as any).host; delete (headers as any)['content-length'];
    return (this.c.fetchImpl ?? fetch)(t.url, { method, headers, body: body ? new Uint8Array(body) : undefined });
  }
  async put(key: string, data: Buffer) { const r = await this.send('PUT', key, data); if (!r.ok) throw new Error(`object storage refused the file (HTTP ${r.status})`); }
  async get(key: string) { const r = await this.send('GET', key); if (!r.ok) throw new Error(`object storage: file not found (HTTP ${r.status})`); return Buffer.from(await r.arrayBuffer()); }
}

/** FILES_STORE=s3 with S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY (S3_PATH_STYLE=true for MinIO). Default: disk. */
export function s3FromEnv(env: Record<string, string | undefined>): S3Config | null {
  const mode = (env.FILES_STORE ?? 'disk').trim();
  if (mode === '' || mode === 'disk') return null;
  if (mode !== 's3') throw new Error(`FILES_STORE "${mode}" is not supported (use "disk" or "s3")`);
  const need = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter(k => !env[k]?.trim());
  if (need.length) throw new Error(`FILES_STORE=s3 needs ${need.join(', ')}`);
  let u: URL; try { u = new URL(env.S3_ENDPOINT!); } catch { throw new Error('S3_ENDPOINT must be an address such as https://s3.eu-west-3.amazonaws.com'); }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname) || /^minio$|^[a-z0-9-]+$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('S3_ENDPOINT must use https (http only for a local MinIO)');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(env.S3_BUCKET!)) throw new Error('S3_BUCKET is not a valid bucket name');
  return { endpoint: `${u.protocol}//${u.host}`, bucket: env.S3_BUCKET!, region: env.S3_REGION!, accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY!, pathStyle: env.S3_PATH_STYLE === 'true' };
}
