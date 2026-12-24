import { ServiceUnavailableException } from '@nestjs/common';

export const SMS = Symbol('SMS');
export interface SmsPort { send(phone: string, text: string): Promise<void> }

/** Used until a real SMS provider is configured. Fails loudly instead of pretending a message was sent. */
export class UnconfiguredSms implements SmsPort {
  async send(): Promise<void> { throw new ServiceUnavailableException({ code: 'sms_not_configured' }); }
}
/** Test/dev adapter that keeps messages in memory. Never use in production. */
export class MemorySms implements SmsPort {
  sent: { phone: string; text: string }[] = [];
  async send(phone: string, text: string) { this.sent.push({ phone, text }); }
  last(phone: string) { return [...this.sent].reverse().find(m => m.phone === phone); }
}
