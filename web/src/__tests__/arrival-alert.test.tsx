import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useArrivalAlert } from '../components/ArrivalAlert';

// A fake Web Audio implementation: counts the tones started.
let tones = 0;
class FakeCtx { state = 'running'; currentTime = 0; destination = {};
  createOscillator() { return { frequency: { value: 0 }, type: '', connect() {}, start() { tones++; }, stop() {} }; }
  createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  resume() { return Promise.resolve(); } }

beforeEach(() => { tones = 0; (window as any).AudioContext = FakeCtx; localStorage.clear(); (navigator as any).vibrate = vi.fn(); });

describe('new arrival alert', () => {
  it('stays quiet on the first list, rings and vibrates once for each new arrival, and not for ones already seen', () => {
    const { result, rerender } = renderHook(({ ids }) => useArrivalAlert(ids, 'k1'), { initialProps: { ids: null as string[] | null } });
    rerender({ ids: ['a', 'b'] }); expect(tones).toBe(0);                    // already there when the screen opened
    rerender({ ids: ['b', 'a'] }); expect(tones).toBe(0);                    // same orders, other order
    rerender({ ids: ['a', 'b', 'c'] }); expect(tones).toBe(3); expect(navigator.vibrate).toHaveBeenCalledTimes(1); expect(result.current.fresh).toBe(1);
    rerender({ ids: ['c'] }); rerender({ ids: ['a', 'c'] }); expect(tones).toBe(3);   // 'a' was seen before: no second ring
  });
  it('can be switched off, and the choice is remembered on this device', () => {
    const { result, rerender } = renderHook(({ ids }) => useArrivalAlert(ids, 'k2'), { initialProps: { ids: [] as string[] } });
    act(() => result.current.toggle()); expect(result.current.on).toBe(false); expect(localStorage.getItem('k2')).toBe('off');
    rerender({ ids: ['x'] }); expect(tones).toBe(0);
    const again = renderHook(() => useArrivalAlert([], 'k2')); expect(again.result.current.on).toBe(false);
  });
  it('without sound support in the browser nothing breaks', async () => {
    delete (window as any).AudioContext; vi.resetModules();
    const fresh = (await import('../components/ArrivalAlert')).useArrivalAlert;
    const { rerender } = renderHook(({ ids }) => fresh(ids, 'k3'), { initialProps: { ids: [] as string[] } });
    expect(() => rerender({ ids: ['n'] })).not.toThrow();
  });
});
