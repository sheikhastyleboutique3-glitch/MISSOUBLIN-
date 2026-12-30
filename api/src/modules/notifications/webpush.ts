import { ECDH, createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'crypto';

/**
 * Web Push without extra packages, as standardised:
 *  - message encryption "aes128gcm" (RFC 8291 / RFC 8188): only the phone that subscribed can read the message, not the push service;
 *  - VAPID (RFC 8292): the push service can check that messages come from this server.
 */
const b64u = (b: Buffer) => b.toString('base64url');
const fromB64u = (s: string) => Buffer.from(s, 'base64url');
const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();

export interface VapidKeys { publicKey: string; privateKey: string }   // base64url: 65-byte uncompressed point, 32-byte scalar
export function generateVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' }) as any; const priv = privateKey.export({ format: 'jwk' }) as any;
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), fromB64u(pub.x), fromB64u(pub.y)])), privateKey: priv.d };
}

/** Encrypts `plain` for one subscription (its p256dh public key and auth secret). Returns the request body. */
export function encryptPayload(plain: Buffer, p256dh: string, auth: string, salt = randomBytes(16), ephemeral?: ECDH): Buffer {
  const ua = fromB64u(p256dh), secret = fromB64u(auth);
  if (ua.length !== 65 || ua[0] !== 4) throw new Error('invalid p256dh key');
  if (secret.length !== 16) throw new Error('invalid auth secret');
  const eph = ephemeral ?? (() => { const e = createECDH('prime256v1'); e.generateKeys(); return e; })();   // a new key for every message
  const as = eph.getPublicKey();
  const shared = eph.computeSecret(ua);
  const ikm = hmac(hmac(secret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'latin1')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'latin1')).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, ct]);
}

/** The Authorization header for one push service (its origin is the token's audience). Valid 12 hours. */
export function vapidHeader(endpoint: string, keys: VapidKeys, subject: string, now = Date.now()): string {
  const pub = fromB64u(keys.publicKey);
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** Push services the server is allowed to call. Anything else is refused, so a subscription can never make the server call an address of the attacker's choice. */
export const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
export function allowedEndpoint(endpoint: string, hosts: RegExp[] = PUSH_HOSTS): boolean {
  let u: URL; try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.some(h => h.test(u.hostname)) && endpoint.length <= 1000;
}
