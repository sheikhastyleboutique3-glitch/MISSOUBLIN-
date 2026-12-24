import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

/** AES-256-GCM with a key derived from the DATA_ENC_KEY secret. Format: v1.iv.tag.ciphertext (base64url). */
export class Cipher {
  private readonly key: Buffer;
  constructor(secret: string) {
    if (!secret || secret.length < 32) throw new Error('DATA_ENC_KEY must be set and at least 32 characters');
    this.key = Buffer.from(hkdfSync('sha256', secret, 'missoublin', 'mfa-secrets', 32));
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
