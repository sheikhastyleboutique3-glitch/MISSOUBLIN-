import { ServiceUnavailableException } from '@nestjs/common';
import { normalizePhone } from '../../common/phone';
import { SmsPort, UnconfiguredSms } from './sms.port';

/**
 * PILOT ONLY. Writes the message (including the code) to the server log instead of sending it,
 * and only for the phone numbers listed in PILOT_PHONES. Any other number gets the same
 * "SMS is not configured" answer as without this mode, so strangers cannot register during a pilot.
 * It never claims to have sent a real SMS: the operator reads the code from the log and gives it to the tester.
 */
export class PilotLogSms implements SmsPort {
  constructor(private readonly allowed: Set<string>, private readonly log: (line: string) => void = l => console.warn(l)) {}
  async send(phone: string, text: string): Promise<void> {
    if (!this.allowed.has(phone)) throw new ServiceUnavailableException({ code: 'sms_not_configured' });
    this.log(`[PILOT SMS - NOT SENT] to=${phone} text=${text}`);
  }
}

/**
 * Picks the SMS adapter from the environment.
 * - SMS_MODE unset or "none": no provider; every send fails with sms_not_configured.
 * - SMS_MODE=pilot-log: PilotLogSms. Needs PILOT_PHONES (comma-separated Algerian numbers) and,
 *   when NODE_ENV=production (the Docker image), also PILOT_ACK=codes-in-server-log so it is never switched on by accident.
 * Anything else is refused at start-up rather than silently falling back.
 */
export function smsFromEnv(env: Record<string, string | undefined>, log?: (line: string) => void): SmsPort {
  const mode = (env.SMS_MODE ?? 'none').trim();
  if (mode === '' || mode === 'none') return new UnconfiguredSms();
  if (mode !== 'pilot-log') throw new Error(`SMS_MODE "${mode}" is not supported (use "none" or "pilot-log")`);
  if (env.NODE_ENV === 'production' && env.PILOT_ACK !== 'codes-in-server-log')
    throw new Error('SMS_MODE=pilot-log writes login codes to the server log. In production it also needs PILOT_ACK=codes-in-server-log');
  const raw = (env.PILOT_PHONES ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!raw.length) throw new Error('SMS_MODE=pilot-log needs PILOT_PHONES (comma-separated phone numbers of the pilot testers)');
  if (raw.length > 50) throw new Error('PILOT_PHONES is limited to 50 numbers: a pilot is a small, known group');
  const allowed = new Set<string>();
  for (const p of raw) { const n = normalizePhone(p); if (!n) throw new Error(`PILOT_PHONES contains an invalid number: ${p}`); allowed.add(n); }
  (log ?? (l => console.warn(l)))(`[PILOT SMS] pilot-log mode is ON for ${allowed.size} number(s). Codes are written to this log and NOT sent. Never use this with real customers.`);
  return new PilotLogSms(allowed, log);
}
