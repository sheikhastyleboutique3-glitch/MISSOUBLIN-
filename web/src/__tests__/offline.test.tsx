import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
// @ts-ignore Vite loads the file as text
import swSource from '../../public/sw.js?raw';
import { I18nProvider } from '../i18n';
import { OfflineNotice } from '../components/Offline';
import dz from '../i18n/dz.json';

// public/sw.js is plain JavaScript run by the browser; its decision function is loaded here without a browser.
const mod: any = { exports: {} };
new Function('module', 'self', swSource as string)(mod, undefined);
const { route, notice } = mod.exports;

describe('offline shell', () => {
  it('never caches the API, offers the three apps offline, not the back office', () => {
    expect(route('/v1/shop/orders', false)).toEqual({ kind: 'network' }); expect(route('/v1/auth/login', true)).toEqual({ kind: 'network' });
    expect(route('/shop/orders/abc', true)).toEqual({ kind: 'page', shell: '/shop.html' }); expect(route('/shop', true)).toEqual({ kind: 'page', shell: '/shop.html' });
    expect(route('/merchant/', true)).toEqual({ kind: 'page', shell: '/merchant.html' }); expect(route('/driver/history', true)).toEqual({ kind: 'page', shell: '/driver.html' });
    expect(route('/merchants', true)).toEqual({ kind: 'network' }); expect(route('/drivers', true)).toEqual({ kind: 'network' });   // back-office screens with similar names
    expect(route('/', true)).toEqual({ kind: 'network' }); expect(route('/approvals', true)).toEqual({ kind: 'network' });
    expect(route('/assets/index-abc123.js', false)).toEqual({ kind: 'asset' }); expect(route('/shop.webmanifest', false)).toEqual({ kind: 'asset' });
  });
  it('says when the phone has no connection, and stops saying it when it is back', () => {
    render(<I18nProvider><OfflineNotice /></I18nProvider>);
    expect(screen.queryByText(dz['offline.notice'])).toBeNull();
    act(() => { window.dispatchEvent(new Event('offline')); }); expect(screen.getByText(dz['offline.notice'])).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('online')); }); expect(screen.queryByText(dz['offline.notice'])).toBeNull();
  });
  it('a pushed message is shown with its text, opens the right app, and never a link to another site', () => {
    expect(notice({ title: 'MISSOUBLIN', body: 'طلب جديد ORD-1', url: '/merchant/', tag: 'new_order' })).toEqual({ title: 'MISSOUBLIN', options: { body: 'طلب جديد ORD-1', tag: 'new_order', renotify: true, icon: '/favicon.svg', badge: '/favicon.svg', data: { url: '/merchant/' } } });
    expect(notice({ url: 'https://evil.example/' }).options.data.url).toBe('/'); expect(notice({ url: '//evil.example/' }).options.data.url).toBe('/'); expect(notice({ url: '/\\evil.example' }).options.data.url).toBe('/'); expect(notice({ url: '/driver/history' }).options.data.url).toBe('/driver/history');
    expect(notice(undefined).title).toBe('MISSOUBLIN');
  });
});
