import { describe, it, expect } from 'vitest';
import { S3FileStore, s3FromEnv, signS3 } from '../src/modules/files/s3-store';

describe('object storage (gap 7)', () => {
  it('signs exactly like the AWS Signature V4 worked example (GET Object)', () => {
    const h = signS3({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', headers: { Range: 'bytes=0-9' }, payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', amzDate: '20130524T000000Z' });
    expect(h.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });
  it('stores and reads back a file, path-style or bucket-in-host, and refuses odd keys', async () => {
    const objects = new Map<string, Buffer>(); const seen: string[] = [];
    const fake = (async (url: string, init: any) => { seen.push(`${init.method} ${url}`); expect(init.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
      if (init.method === 'PUT') { objects.set(url, Buffer.from(init.body)); return new Response(null, { status: 200 }); }
      const b = objects.get(url); return b ? new Response(new Uint8Array(b), { status: 200 }) : new Response('no', { status: 404 }); }) as any;
    const s = new S3FileStore({ endpoint: 'http://minio:9000', bucket: 'msb-files', region: 'us-east-1', accessKeyId: 'a', secretAccessKey: 'b', pathStyle: true, fetchImpl: fake });
    await s.put('2030/abc-123', Buffer.from('ciphertext')); expect((await s.get('2030/abc-123')).toString()).toBe('ciphertext');
    expect(seen[0]).toBe('PUT http://minio:9000/msb-files/2030/abc-123');
    await expect(s.get('2030/missing')).rejects.toThrow(/404/); await expect(s.put('../etc/passwd', Buffer.from('x'))).rejects.toThrow(/invalid storage key/);
    const v = new S3FileStore({ endpoint: 'https://s3.eu-west-3.amazonaws.com', bucket: 'msb-files', region: 'eu-west-3', accessKeyId: 'a', secretAccessKey: 'b', pathStyle: false, fetchImpl: fake });
    await v.put('2030/x', Buffer.from('y')); expect(seen.at(-1)).toBe('PUT https://msb-files.s3.eu-west-3.amazonaws.com/2030/x');
  });
  it('the configuration is all or nothing, https except for a local MinIO', () => {
    expect(s3FromEnv({})).toBeNull(); expect(s3FromEnv({ FILES_STORE: 'disk' })).toBeNull();
    const ok = { FILES_STORE: 's3', S3_ENDPOINT: 'https://s3.eu-west-3.amazonaws.com', S3_BUCKET: 'msb-files', S3_REGION: 'eu-west-3', S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 'b' };
    expect(s3FromEnv(ok)).toMatchObject({ bucket: 'msb-files', pathStyle: false });
    expect(() => s3FromEnv({ FILES_STORE: 'ftp' })).toThrow(/not supported/); expect(() => s3FromEnv({ FILES_STORE: 's3' })).toThrow(/S3_ENDPOINT/);
    expect(() => s3FromEnv({ ...ok, S3_ENDPOINT: 'http://s3.example.com' })).toThrow(/https/);
    expect(s3FromEnv({ ...ok, S3_ENDPOINT: 'http://minio:9000', S3_PATH_STYLE: 'true' })).toMatchObject({ endpoint: 'http://minio:9000', pathStyle: true });
    expect(() => s3FromEnv({ ...ok, S3_BUCKET: 'Bad_Bucket' })).toThrow(/bucket/);
  });
});
