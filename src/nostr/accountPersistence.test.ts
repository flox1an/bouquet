/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  extensionGetPublicKey: vi.fn(),
  bunkerFromURI: vi.fn(),
  created: [] as Array<{ kind: string; pubkey: string; signer: unknown }>,
}));

vi.mock('applesauce-accounts/accounts', () => ({
  ExtensionAccount: class {
    constructor(
      readonly pubkey: string,
      readonly signer: unknown
    ) {
      mocks.created.push({ kind: 'extension', pubkey, signer });
    }
  },
  NostrConnectAccount: class {
    constructor(
      readonly pubkey: string,
      readonly signer: unknown
    ) {
      mocks.created.push({ kind: 'bunker', pubkey, signer });
    }
  },
}));

vi.mock('applesauce-signers', () => ({
  ExtensionSigner: class {
    getPublicKey = mocks.extensionGetPublicKey;
  },
  NostrConnectSigner: { fromBunkerURI: mocks.bunkerFromURI },
}));

import {
  loadAccountsFromStorage,
  loadActiveAccount,
  removeAccountFromStorage,
  restoreAccountsToManager,
  saveAccountToStorage,
  saveActiveAccount,
  type PersistedAccount,
} from './accountPersistence';

const ACCOUNTS_KEY = 'bouquet:accounts';
const PUBKEY = 'a'.repeat(64);
const OTHER_PUBKEY = 'b'.repeat(64);

// jsdom's localStorage is unreliable in this environment; use an explicit map.
const storageValues = new Map<string, string>();
const fakeStorage = Object.create(Storage.prototype) as Storage;
Object.defineProperties(fakeStorage, {
  getItem: { value: (key: string) => storageValues.get(key) ?? null },
  setItem: { value: (key: string, value: string) => storageValues.set(key, value), configurable: true },
  removeItem: { value: (key: string) => storageValues.delete(key), configurable: true },
  clear: { value: () => storageValues.clear() },
});
vi.stubGlobal('localStorage', fakeStorage);

const storedAccounts = () => JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? '[]') as PersistedAccount[];

function fakeAccountManager() {
  const accounts: Array<{ pubkey: string }> = [];
  const manager = {
    accounts,
    active: undefined as { pubkey: string } | undefined,
    addAccount: vi.fn((account: { pubkey: string }) => {
      accounts.push(account);
    }),
    setActive: vi.fn((account: { pubkey: string }) => {
      manager.active = account;
    }),
    clearActive: vi.fn(),
  };
  return manager;
}

function setExtension(pubkey?: string) {
  if (pubkey === undefined) {
    Reflect.deleteProperty(window, 'nostr');
  } else {
    Object.defineProperty(window, 'nostr', { value: { getPublicKey: vi.fn() }, configurable: true, writable: true });
  }
}

beforeEach(() => {
  localStorage.clear();
  mocks.extensionGetPublicKey.mockReset();
  mocks.bunkerFromURI.mockReset();
  mocks.created.length = 0;
  setExtension(PUBKEY);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'nostr');
});

describe('account storage', () => {
  it('saves an account once, preserving createdAt when the same pubkey is re-saved', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'extension');
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'bunker', 'bunker://example');

    expect(storedAccounts()).toEqual([{ pubkey: PUBKEY, method: 'bunker', data: 'bunker://example', createdAt: 1000 }]);
  });

  it('never stores key material for nsec accounts', () => {
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'nsec', 'nsec1secret');
    expect(storedAccounts()[0].data).toBeUndefined();
  });

  it('returns an empty list for missing, non-array or corrupt storage and clears corrupt data', () => {
    expect(loadAccountsFromStorage()).toEqual([]);

    localStorage.setItem(ACCOUNTS_KEY, '{"not":"an array"}');
    expect(loadAccountsFromStorage()).toEqual([]);

    localStorage.setItem(ACCOUNTS_KEY, '{broken');
    expect(loadAccountsFromStorage()).toEqual([]);
    expect(localStorage.getItem(ACCOUNTS_KEY)).toBeNull();
  });

  it('does not throw when storage read or write fails', () => {
    vi.spyOn(fakeStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => saveAccountToStorage({ pubkey: PUBKEY } as never, 'extension')).not.toThrow();
    expect(() => saveActiveAccount(PUBKEY)).not.toThrow();
  });

  it('saves, loads and clears the active account', () => {
    saveActiveAccount(PUBKEY);
    expect(loadActiveAccount()).toBe(PUBKEY);
    saveActiveAccount(null);
    expect(loadActiveAccount()).toBeNull();
  });

  it('removes an account and only clears active when it matched the removed pubkey', () => {
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'extension');
    saveAccountToStorage({ pubkey: OTHER_PUBKEY } as never, 'extension');
    saveActiveAccount(OTHER_PUBKEY);

    removeAccountFromStorage(PUBKEY);
    expect(storedAccounts().map(acc => acc.pubkey)).toEqual([OTHER_PUBKEY]);
    expect(loadActiveAccount()).toBe(OTHER_PUBKEY);

    saveActiveAccount(PUBKEY);
    removeAccountFromStorage(PUBKEY);
    expect(loadActiveAccount()).toBeNull();
  });
});

describe('restoreAccountsToManager', () => {
  it('does nothing when no accounts are stored', async () => {
    const manager = fakeAccountManager();
    await restoreAccountsToManager(manager as never);
    expect(manager.addAccount).not.toHaveBeenCalled();
  });

  it('restores a matching extension account and activates it', async () => {
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'extension');
    saveActiveAccount(PUBKEY);
    mocks.extensionGetPublicKey.mockResolvedValue(PUBKEY);
    const manager = fakeAccountManager();

    await restoreAccountsToManager(manager as never);

    expect(mocks.created).toHaveLength(1);
    expect(manager.addAccount).toHaveBeenCalledOnce();
    expect(manager.setActive).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }));
  });

  it('drops an extension account whose pubkey no longer matches', async () => {
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'extension');
    mocks.extensionGetPublicKey.mockResolvedValue(OTHER_PUBKEY);
    const manager = fakeAccountManager();

    await restoreAccountsToManager(manager as never);

    expect(manager.addAccount).not.toHaveBeenCalled();
    expect(loadAccountsFromStorage()).toEqual([]);
  });

  it('waits for a late extension and restores once it appears', async () => {
    vi.useFakeTimers();
    setExtension(undefined);
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'extension');
    mocks.extensionGetPublicKey.mockResolvedValue(PUBKEY);
    const manager = fakeAccountManager();

    const restoring = restoreAccountsToManager(manager as never);
    await vi.advanceTimersByTimeAsync(100);
    expect(manager.addAccount).not.toHaveBeenCalled();

    setExtension(PUBKEY);
    await vi.advanceTimersByTimeAsync(100);
    await restoring;

    expect(manager.addAccount).toHaveBeenCalledOnce();
  });

  it('gives up on a missing extension after the timeout and drops the account', async () => {
    vi.useFakeTimers();
    setExtension(undefined);
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'extension');
    const manager = fakeAccountManager();

    const restoring = restoreAccountsToManager(manager as never);
    await vi.advanceTimersByTimeAsync(3000);
    await restoring;

    expect(manager.addAccount).not.toHaveBeenCalled();
    expect(loadAccountsFromStorage()).toEqual([]);
  });

  it.each(['nsec', 'npub'] as const)('keeps stored %s accounts but does not restore them', async method => {
    saveAccountToStorage({ pubkey: PUBKEY } as never, method);
    const manager = fakeAccountManager();

    await restoreAccountsToManager(manager as never);

    expect(manager.addAccount).not.toHaveBeenCalled();
    expect(storedAccounts().map(acc => acc.pubkey)).toEqual([PUBKEY]);
  });

  it('restores a bunker account using its stored URI', async () => {
    const signer = { getPublicKey: vi.fn().mockResolvedValue(PUBKEY) };
    mocks.bunkerFromURI.mockResolvedValue(signer);
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'bunker', 'bunker://remote');
    const manager = fakeAccountManager();

    await restoreAccountsToManager(manager as never);

    expect(mocks.bunkerFromURI).toHaveBeenCalledWith('bunker://remote');
    expect(manager.addAccount).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }));
  });

  it('drops bunker accounts with a missing URI, failed connection or mismatched pubkey', async () => {
    for (const [uri, failure] of [
      [undefined, null],
      ['bunker://broken', new Error('connection refused')],
      ['bunker://wrong', null],
    ] as const) {
      localStorage.clear();
      mocks.created.length = 0;
      mocks.bunkerFromURI.mockReset();
      if (failure) mocks.bunkerFromURI.mockRejectedValue(failure);
      else mocks.bunkerFromURI.mockResolvedValue({ getPublicKey: vi.fn().mockResolvedValue(OTHER_PUBKEY) });
      saveAccountToStorage({ pubkey: PUBKEY } as never, 'bunker', uri);
      const manager = fakeAccountManager();

      await restoreAccountsToManager(manager as never);

      expect(manager.addAccount).not.toHaveBeenCalled();
      expect(loadAccountsFromStorage()).toEqual([]);
    }
  });

  it('clears a stored active pubkey that was not restored', async () => {
    saveAccountToStorage({ pubkey: PUBKEY } as never, 'nsec');
    saveActiveAccount(PUBKEY);
    const manager = fakeAccountManager();

    await restoreAccountsToManager(manager as never);

    expect(loadActiveAccount()).toBeNull();
  });

  it('drops unknown account methods instead of keeping them forever', async () => {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify([{ pubkey: PUBKEY, method: 'mystery', createdAt: 1 }]));
    const manager = fakeAccountManager();

    await restoreAccountsToManager(manager as never);

    expect(manager.addAccount).not.toHaveBeenCalled();
    expect(loadAccountsFromStorage()).toEqual([]);
  });
});
