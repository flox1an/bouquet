import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Dispatch, SetStateAction } from 'react';

const inMemoryData = new Map<string, boolean>();
const callbacks = new Set<(key: string) => void>();

function notify(key: string) {
  for (const callback of [...callbacks]) callback(key);
}

export default function useLocalStorageState(
  key: string,
  options: { defaultValue: boolean }
): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [defaultValue] = useState(options.defaultValue);
  const storageItem = useRef<{ string: string | null; parsed: boolean }>({ string: null, parsed: undefined as unknown as boolean });
  const value = useSyncExternalStore(
    useCallback(onStoreChange => {
      const callback = (changedKey: string) => { if (key === changedKey) onStoreChange(); };
      callbacks.add(callback);
      return () => { callbacks.delete(callback); };
    }, [key]),
    () => {
      let string: string | null = null;
      try { string = localStorage.getItem(key); } catch { /* use memory */ }
      if (inMemoryData.has(key)) {
        storageItem.current.parsed = inMemoryData.get(key)!;
      } else if (string !== storageItem.current.string) {
        try {
          storageItem.current.parsed = string === null ? defaultValue : string === 'undefined' ? undefined as unknown as boolean : JSON.parse(string);
        } catch {
          storageItem.current.parsed = defaultValue;
        }
      }
      storageItem.current.string = string;
      if (string === null) {
        try {
          const serialized = JSON.stringify(defaultValue);
          localStorage.setItem(key, serialized);
          storageItem.current = { string: serialized, parsed: defaultValue };
        } catch { /* use memory */ }
      }
      return storageItem.current.parsed;
    },
    () => defaultValue
  );
  const setState = useCallback((next: SetStateAction<boolean>) => {
    const newValue = next instanceof Function ? next(storageItem.current.parsed) : next;
    try {
      localStorage.setItem(key, JSON.stringify(newValue));
      inMemoryData.delete(key);
    } catch {
      inMemoryData.set(key, newValue);
    }
    notify(key);
  }, [key]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      let storage: Storage | undefined;
      try { storage = localStorage; } catch { /* storage unavailable */ }
      if (event.key === key && event.storageArea === storage) notify(key);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  return [value, setState];
}
