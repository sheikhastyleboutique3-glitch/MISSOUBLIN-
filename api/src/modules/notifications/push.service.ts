import { BadRequestException, Inject, Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { t } from '../../i18n/i18n';
import { AuthUser } from '../identity/auth.service';
import { allowedEndpoint, encryptPayload, PUSH_HOSTS, vapidHeader, VapidKeys } from './webpush';

export const PUSH_CONFIG = Symbol('PUSH_CONFIG');
export interface PushConfig { keys: VapidKeys; subject: string; hosts?: RegExp[]; fetchImpl?: typeof fetch }

/**
 * PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY (from `npm run push:keys`) and PUSH_SUBJECT (mailto:you@company.dz) switch push on.
 * Without them push is off and the in-app inbox works as before. Half a configuration is refused at start-up.
 */
export function pushFromEnv(env: Record<string, string | undefined>): PushConfig | null {
  const pub = env.PUSH_VAPID_PUBLIC_KEY?.trim(), priv = env.PUSH_VAPID_PRIVATE_KEY?.trim(), sub = env.PUSH_SUBJECT?.trim();
  if (!pub && !priv && !sub) return null;
  if (!pub || !priv || !sub) throw new Error('Push needs all three: PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY and PUSH_SUBJECT');
  if (Buffer.from(pub, 'base64url').length !== 65 || Buffer.from(priv, 'base64url').length !== 32) throw new Error('PUSH_VAPID_* keys are not valid: generate them with npm run push:keys');
  if (!/^(mailto:[^@\s]+@[^@\s]+|https:\/\/\S+)$/.test(sub)) throw new Error('PUSH_SUBJECT must be mailto:you@company.dz or an https address');
  return { keys: { publicKey: pub, privateKey: priv }, subject: sub };
}

const APP_URL: Record<string, string> = { merchant: '/merchant/', driver: '/driver/', customer: '/shop/orders', staff: '/' };
const STALE_MS = 60 * 60 * 1000;          // a notification older than an hour is not pushed any more (it is still in the inbox)

/**
 * Sends each new in-app notification to the person's subscribed devices, once. Several servers can run it together:
 * each notification is claimed atomically. If sending fails the notification stays in the inbox; push is a convenience, not the record.
 */
@Injectable()
export class PushService implements OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  constructor(@Inject(DB) private readonly db: Db, @Inject(PUSH_CONFIG) private readonly cfg: PushConfig | null) {}

  status() { return { enabled: !!this.cfg, publicKey: this.cfg?.keys.publicKey ?? null }; }
  private need() { if (!this.cfg) throw new ServiceUnavailableException({ code: 'push_not_configured' }); return this.cfg; }

  async subscribe(u: AuthUser, d: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    const cfg = this.need();
    if (!allowedEndpoint(d.endpoint, cfg.hosts ?? PUSH_HOSTS)) throw new BadRequestException({ code: 'push_endpoint_not_allowed' });
    if (Buffer.from(d.keys.p256dh, 'base64url').length !== 65 || Buffer.from(d.keys.auth, 'base64url').length !== 16) throw new BadRequestException({ code: 'push_keys_invalid' });
    // One device, one owner: if this phone was registered by another account, it now belongs to whoever signed in on it.
    await this.db.query(`insert into push_subscriptions(user_id,endpoint,p256dh,auth) values ($1,$2,$3,$4)
      on conflict (endpoint) do update set user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, failures=0`, [u.id, d.endpoint, d.keys.p256dh, d.keys.auth]);
    return { subscribed: true };
  }
  async unsubscribe(u: AuthUser, endpoint: string) {
    await this.db.query('delete from push_subscriptions where endpoint=$1 and user_id=$2', [endpoint, u.id]);
    return { subscribed: false };
  }
  async mine(u: AuthUser) { return { devices: (await this.db.query('select count(*)::int as n from push_subscriptions where user_id=$1', [u.id])).rows[0].n }; }

  start(everyMs = 10_000) { if (!this.cfg || this.timer) return; this.timer = setInterval(() => { this.deliverPending().catch(e => console.error('push delivery failed:', e.message)); }, everyMs); this.timer.unref(); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async deliverPending(now = new Date()) {
    if (!this.cfg) return { sent: 0, failed: 0, removed: 0 };
    const cfg = this.cfg; const f = cfg.fetchImpl ?? fetch;
    await this.db.query(`update notifications set pushed_at=$1 where pushed_at is null and created_at < $2`, [now, new Date(now.getTime() - STALE_MS)]);
    const claimed = (await this.db.query(
      `update notifications n set pushed_at=$1 from users u
        where n.id in (select id from notifications where pushed_at is null order by created_at limit 200 for update skip locked) and u.id=n.user_id
        returning n.id, n.user_id, n.kind, n.params, u.preferred_language as lang, u.user_type as type`, [now])).rows;
    let sent = 0, failed = 0, removed = 0;
    for (const n of claimed) {
      const subs = (await this.db.query('select id, endpoint, p256dh, auth from push_subscriptions where user_id=$1', [n.user_id])).rows;
      if (!subs.length) continue;
      const body = Buffer.from(JSON.stringify({ title: 'MISSOUBLIN', body: t(`notify.${n.kind}`, n.lang, typeof n.params === 'string' ? JSON.parse(n.params) : n.params), url: APP_URL[n.type] ?? '/', tag: n.kind }));
      for (const s of subs) {
        try {
          const r = await f(s.endpoint, { method: 'POST', headers: { 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high', authorization: vapidHeader(s.endpoint, cfg.keys, cfg.subject, now.getTime()) }, body: new Uint8Array(encryptPayload(body, s.p256dh, s.auth)) });
          if (r.status === 404 || r.status === 410) { await this.db.query('delete from push_subscriptions where id=$1', [s.id]); removed++; continue; }   // the phone unsubscribed or the app was removed
          if (!r.ok) throw new Error(`push service answered ${r.status}`);
          await this.db.query('update push_subscriptions set last_ok_at=$2, failures=0 where id=$1', [s.id, now]); sent++;
        } catch {
          failed++;
          const x = (await this.db.query('update push_subscriptions set failures=failures+1 where id=$1 returning failures', [s.id])).rows[0];
          if (x && x.failures >= 5) { await this.db.query('delete from push_subscriptions where id=$1', [s.id]); removed++; }
        }
      }
    }
    return { sent, failed, removed };
  }
}
