import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '../i18n';
import { PushSwitch } from '../components/PushSwitch';
import { fakeApi } from './fake-api';
import dz from '../i18n/dz.json';

let sub: any = null; let permission = 'default'; let asked = 0;
beforeEach(() => {
  sub = null; permission = 'default'; asked = 0; sessionStorage.setItem('msb.refresh', 'r');
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  (window as any).PushManager = function () {};
  (window as any).Notification = { get permission() { return permission; }, requestPermission: vi.fn(async () => { asked++; return permission === 'denied' ? 'denied' : (permission = 'granted'); }) };
  const pushManager = { getSubscription: async () => sub, subscribe: vi.fn(async (o: any) => { sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/d1', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/d1', keys: { p256dh: 'PUB', auth: 'AUTH' } }), unsubscribe: vi.fn(async () => { sub = null; }), o }; return sub; }) };
  Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager }) }, configurable: true });
});
const mount = () => render(<I18nProvider><PushSwitch /></I18nProvider>);

describe('push switch', () => {
  it('asks the phone first, subscribes with the server key, and registers the device; then can be turned off', async () => {
    const api = fakeApi({ 'GET /push/status': () => ({ body: { enabled: true, publicKey: 'BAAA', devices: 0 } }), 'POST /push/subscriptions': () => ({ body: { subscribed: true } }), 'POST /push/subscriptions/remove': () => ({ body: { subscribed: false } }) });
    mount(); fireEvent.click(await screen.findByRole('button', { name: (n: string) => n.includes(dz['push.turn_on']) }));
    await waitFor(() => expect(api.calls.find(c => c.path === '/push/subscriptions')?.body).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/d1', keys: { p256dh: 'PUB', auth: 'AUTH' } }));
    expect(asked).toBe(1); expect(sub.o.userVisibleOnly).toBe(true); expect(Array.from(sub.o.applicationServerKey)).toEqual([4, 0, 0]);
    fireEvent.click(await screen.findByRole('button', { name: (n: string) => n.includes(dz['push.on']) }));
    await waitFor(() => expect(api.calls.find(c => c.path === '/push/subscriptions/remove')?.body).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/d1' }));
  });
  it('a refusal by the person is respected: nothing is sent to the server', async () => {
    permission = 'denied';
    const api = fakeApi({ 'GET /push/status': () => ({ body: { enabled: true, publicKey: 'BAAA', devices: 0 } }) });
    mount(); expect(await screen.findByText(dz['push.denied'])).toBeInTheDocument();
    expect(screen.getByRole('button', { name: (n: string) => n.includes(dz['push.turn_on']) })).toBeDisabled(); expect(api.calls.some(c => c.method === 'POST')).toBe(false);
  });
  it('is not shown when the server has no push', async () => {
    const api = fakeApi({ 'GET /push/status': () => ({ body: { enabled: false, publicKey: null, devices: 0 } }) });
    const { container } = mount(); await waitFor(() => expect(api.calls.some(c => c.path === '/push/status')).toBe(true));
    expect(container.querySelector('button')).toBeNull();
  });
});
