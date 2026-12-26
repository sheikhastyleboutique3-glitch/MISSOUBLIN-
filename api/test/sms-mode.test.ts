import { describe, it, expect } from 'vitest';
import { smsFromEnv, PilotLogSms } from '../src/modules/messaging/sms-from-env';
import { UnconfiguredSms } from '../src/modules/messaging/sms.port';

const ok = { SMS_MODE: 'pilot-log', PILOT_PHONES: '0555 12 34 56, +213661000002' };

describe('SMS adapter chosen from the environment', () => {
  it('without SMS_MODE there is no provider: sending fails, nothing pretends to be sent', async () => {
    for (const env of [{}, { SMS_MODE: 'none' }, { SMS_MODE: '' }]) {
      const s = smsFromEnv(env);
      expect(s).toBeInstanceOf(UnconfiguredSms);
      await expect(s.send('+213555123456', 'x')).rejects.toMatchObject({ response: { code: 'sms_not_configured' } });
    }
  });

  it('refuses unknown modes instead of falling back silently', () => {
    expect(() => smsFromEnv({ SMS_MODE: 'twilio' })).toThrow(/not supported/);
    expect(() => smsFromEnv({ SMS_MODE: 'log' })).toThrow(/not supported/);
  });

  it('pilot-log needs an explicit list of tester numbers, all valid, at most 50', () => {
    expect(() => smsFromEnv({ SMS_MODE: 'pilot-log' })).toThrow(/PILOT_PHONES/);
    expect(() => smsFromEnv({ SMS_MODE: 'pilot-log', PILOT_PHONES: ' , ' })).toThrow(/PILOT_PHONES/);
    expect(() => smsFromEnv({ SMS_MODE: 'pilot-log', PILOT_PHONES: '0555123456,12345' })).toThrow(/invalid number: 12345/);
    const many = Array.from({ length: 51 }, (_, i) => `0555${String(i).padStart(6, '0')}`).join(',');
    expect(() => smsFromEnv({ SMS_MODE: 'pilot-log', PILOT_PHONES: many })).toThrow(/50/);
  });

  it('in production (the Docker image) it also needs the written acknowledgement', () => {
    expect(() => smsFromEnv({ ...ok, NODE_ENV: 'production' })).toThrow(/PILOT_ACK/);
    expect(() => smsFromEnv({ ...ok, NODE_ENV: 'production', PILOT_ACK: 'yes' })).toThrow(/PILOT_ACK/);
    expect(smsFromEnv({ ...ok, NODE_ENV: 'production', PILOT_ACK: 'codes-in-server-log' }, () => {})).toBeInstanceOf(PilotLogSms);
  });

  it('logs the code only for listed numbers, says clearly it was NOT sent, and refuses every other number', async () => {
    const lines: string[] = [];
    const s = smsFromEnv(ok, l => lines.push(l));
    expect(lines[0]).toMatch(/pilot-log mode is ON for 2 number\(s\).*NOT sent/);
    await s.send('+213555123456', 'MISSOUBLIN: 123456');
    expect(lines[1]).toBe('[PILOT SMS - NOT SENT] to=+213555123456 text=MISSOUBLIN: 123456');
    await expect(s.send('+213555999999', 'MISSOUBLIN: 654321')).rejects.toMatchObject({ response: { code: 'sms_not_configured' } });
    expect(lines.join('\n')).not.toContain('654321');
  });
});

describe('pilot-log mode end to end', () => {
  it('a listed tester registers and verifies with the code from the log; an unlisted number gets an account but no code', async () => {
    const { PGlite } = await import('@electric-sql/pglite'); const { Test } = await import('@nestjs/testing');
    const { PGliteDb, SECRET, ENC } = await import('./helpers'); const { migrate } = await import('../src/db/migrate');
    const { bootstrapCompany } = await import('../src/modules/identity/bootstrap'); const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/setup'); const { MemoryFileStore } = await import('../src/modules/files/file-store');
    const request = (await import('supertest')).default;
    const db = new PGliteDb(new PGlite({ parsers: { 1082: (v: string) => v } })); await migrate(db);
    await bootstrapCompany(db, { companyName: 'P', ownerEmail: 'o@p.dz', ownerName: 'O', ownerPassword: 'correct-horse-battery' });
    const lines: string[] = []; const sms = smsFromEnv({ SMS_MODE: 'pilot-log', PILOT_PHONES: '0555123456' }, l => lines.push(l));
    const high = { default: { limit: 1e5, windowMs: 6e4 }, auth: { limit: 1e5, windowMs: 6e4 } };
    const mod = await Test.createTestingModule({ imports: [AppModule.register(db, SECRET, ENC, high as any, sms, undefined, new MemoryFileStore())] }).compile();
    const app = configureApp(mod.createNestApplication()); await app.init(); const http = () => request(app.getHttpServer());
    try {
      const a = await http().post('/v1/shop/register').send({ phone: '0555123456', fullName: 'Tester', password: 'secret-pass' });
      expect(a.body.otpSent).toBe(true);
      const code = /text=MISSOUBLIN: (\d{6})/.exec(lines.at(-1)!)![1];
      expect((await http().post('/v1/shop/phone/verify').send({ phone: '0555123456', code })).body.verified).toBe(true);
      const b = await http().post('/v1/shop/register').send({ phone: '0555999999', fullName: 'Stranger', password: 'secret-pass' });
      expect(b.body.otpSent).toBe(false); expect(lines.some(l => l.includes('0555999999') || l.includes('+213555999999'))).toBe(false);
    } finally { await app.close(); }
  });
});
