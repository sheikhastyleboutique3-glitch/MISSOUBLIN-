import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

/** AES-256-GCM with a key derived from the DATA_ENC_KEY secret. Format: v1.iv.tag.ciphertext (base64url). */
export class Cipher {
  private readonly key: Buffer;
  private readonly fileKey: Buffer;
  constructor(secret: string) {
    if (!secret || secret.length < 32) throw new Error('DATA_ENC_KEY must be set and at least 32 characters');
    this.key = Buffer.from(hkdfSync('sha256', secret, 'missoublin', 'mfa-secrets', 32));
    this.fileKey = Buffer.from(hkdfSync('sha256', secret, 'missoublin', 'files', 32)); // a separate key for stored files
  }
  /** Files: "MSB1" + iv(12) + tag(16) + ciphertext. */
  encryptBytes(plain: Buffer): Buffer {
    const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', this.fileKey, iv);
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([Buffer.from('MSB1'), iv, c.getAuthTag(), ct]);
  }
  decryptBytes(blob: Buffer): Buffer {
    if (blob.subarray(0, 4).toString() !== 'MSB1') throw new Error('unknown file format');
    const d = createDecipheriv('aes-256-gcm', this.fileKey, blob.subarray(4, 16)); d.setAuthTag(blob.subarray(16, 32));
    return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
  }
  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
  }
  decrypt(token: string): string {
    const [v, iv, tag, ct] = token.split('.');
    if (v !== 'v1') throw new Error('unknown ciphertext version');
    const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  }
}
