/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import useLocalStorageState from './useLocalStorageState';

const values = new Map<string, string>();
const storage = Object.create(Storage.prototype) as Storage;
Object.defineProperties(storage, {
  getItem: { value: (key: string) => values.get(key) ?? null },
  setItem: { value: (key: string, value: string) => values.set(key, value), configurable: true },
  clear: { value: () => values.clear() },
});
vi.stubGlobal('localStorage', storage);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('useLocalStorageState', () => {
  it('synchronizes instances and storage events, including the in-memory fallback', () => {
    localStorage.setItem('autologin', 'true');
    const first = renderHook(() => useLocalStorageState('autologin', { defaultValue: false }));
    const second = renderHook(() => useLocalStorageState('autologin', { defaultValue: false }));
    expect(first.result.current[0]).toBe(true);
    act(() => first.result.current[1](false));
    expect(second.result.current[0]).toBe(false);
    expect(localStorage.getItem('autologin')).toBe('false');
    act(() => {
      localStorage.setItem('autologin', 'true');
      const event = new StorageEvent('storage', { key: 'autologin' });
      Object.defineProperty(event, 'storageArea', { value: storage });
      window.dispatchEvent(event);
    });
    expect(first.result.current[0]).toBe(true);
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('unavailable'); });
    act(() => first.result.current[1](false));
    expect(second.result.current[0]).toBe(false);
  });
});
