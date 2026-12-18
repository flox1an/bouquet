/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { nip19 } from 'nostr-tools';

const mocks = vi.hoisted(() => {
  const accountManager = {
    accounts: [] as Array<{ pubkey: string }>,
    active: undefined as { pubkey: string } | undefined,
    addAccount: vi.fn(),
    setActive: vi.fn(),
    removeAccount: vi.fn(),
    clearActive: vi.fn(),
  };
  return {
    accountManager,
    promptPassword: vi.fn(),
    saveAccountToStorage: vi.fn(),
    saveActiveAccount: vi.fn(),
    removeAccountFromStorage: vi.fn(),
    extensionGetPublicKey: vi.fn(),
    fromBunkerURI: vi.fn(),
    fromKey: vi.fn(),
    decrypt: vi.fn(),
    ExtensionAccount: vi.fn(),
    NostrConnectAccount: vi.fn(),
  };
});

vi.mock('applesauce-react/hooks', () => ({ useAccountManager: () => mocks.accountManager }));
vi.mock('applesauce-accounts/accounts', () => ({
  ExtensionAccount: class {
    constructor(
      readonly pubkey: string,
      readonly signer: unknown
    ) {
      mocks.ExtensionAccount(pubkey, signer);
      mocks.accountManager.accounts.push({ pubkey });
    }
  },
  NostrConnectAccount: class {
    constructor(
      readonly pubkey: string,
      readonly signer: unknown
    ) {
      mocks.NostrConnectAccount(pubkey, signer);
      mocks.accountManager.accounts.push({ pubkey });
    }
  },
  PrivateKeyAccount: {
    fromKey: (key: Uint8Array) => {
      const account = { pubkey: 'a'.repeat(64), signer: { getPublicKey: vi.fn().mockResolvedValue('a'.repeat(64)) } };
      mocks.fromKey(key);
      return account;
    },
  },
}));
vi.mock('applesauce-signers', () => ({
  ExtensionSigner: class {
    getPublicKey = mocks.extensionGetPublicKey;
  },
  NostrConnectSigner: { fromBunkerURI: (...args: unknown[]) => mocks.fromBunkerURI(...args) },
}));
vi.mock('../nostr/accountPersistence', () => ({
  saveAccountToStorage: (...args: unknown[]) => mocks.saveAccountToStorage(...args),
  saveActiveAccount: (...args: unknown[]) => mocks.saveActiveAccount(...args),
  removeAccountFromStorage: (...args: unknown[]) => mocks.removeAccountFromStorage(...args),
}));
vi.mock('../components/PasswordPromptProvider', () => ({
  usePasswordPrompt: () => ({ promptPassword: (...args: unknown[]) => mocks.promptPassword(...args) }),
}));
vi.mock('nostr-tools/nip49', () => ({ decrypt: (...args: unknown[]) => mocks.decrypt(...args) }));

import { ExtensionMissingError, useLoginActions } from './useLoginActions';

const PUBKEY = 'a'.repeat(64);
const OTHER_PUBKEY = 'b'.repeat(64);

function setExtensionPresent(present: boolean) {
  if (present) {
    Object.defineProperty(window, 'nostr', { value: {}, configurable: true, writable: true });
  } else {
    Reflect.deleteProperty(window, 'nostr');
  }
}

beforeEach(() => {
  mocks.accountManager.accounts.length = 0;
  mocks.accountManager.active = undefined;
  mocks.accountManager.addAccount.mockReset();
  mocks.accountManager.setActive.mockReset();
  mocks.accountManager.removeAccount.mockReset();
  mocks.accountManager.clearActive.mockReset();
  mocks.promptPassword.mockReset();
  mocks.saveAccountToStorage.mockReset();
  mocks.saveActiveAccount.mockReset();
  mocks.removeAccountFromStorage.mockReset();
  mocks.extensionGetPublicKey.mockReset();
  mocks.fromBunkerURI.mockReset();
  mocks.fromKey.mockReset();
  mocks.decrypt.mockReset();
  mocks.ExtensionAccount.mockReset();
  mocks.NostrConnectAccount.mockReset();
  vi.spyOn(window, 'open').mockImplementation(() => null);
  setExtensionPresent(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'nostr');
});

describe('useLoginActions.extension', () => {
  it('throws ExtensionMissingError when no NIP-07 extension is present', async () => {
    setExtensionPresent(false);
    const { result } = renderHook(() => useLoginActions());

    await expect(result.current.extension()).rejects.toBeInstanceOf(ExtensionMissingError);
    expect(mocks.saveActiveAccount).not.toHaveBeenCalled();
  });

  it('adds, activates and persists the extension account', async () => {
    mocks.extensionGetPublicKey.mockResolvedValue(PUBKEY);
    const { result } = renderHook(() => useLoginActions());

    await result.current.extension();

    expect(mocks.ExtensionAccount).toHaveBeenCalledWith(PUBKEY, expect.anything());
    expect(mocks.accountManager.addAccount).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }));
    expect(mocks.accountManager.setActive).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }));
    expect(mocks.saveAccountToStorage).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }), 'extension');
    expect(mocks.saveActiveAccount).toHaveBeenCalledWith(PUBKEY);
  });

  it('does not persist anything when the extension rejects', async () => {
    mocks.extensionGetPublicKey.mockRejectedValue(new Error('user denied'));
    const { result } = renderHook(() => useLoginActions());

    await expect(result.current.extension()).rejects.toThrow('user denied');
    expect(mocks.accountManager.addAccount).not.toHaveBeenCalled();
    expect(mocks.saveAccountToStorage).not.toHaveBeenCalled();
  });
});

describe('useLoginActions.bunker', () => {
  it.each(['', '   '])('rejects an empty bunker URI %j', async uri => {
    const { result } = renderHook(() => useLoginActions());
    await expect(result.current.bunker(uri)).rejects.toThrow('Bunker URI is required');
    expect(mocks.fromBunkerURI).not.toHaveBeenCalled();
  });

  it('rejects a bunker URI with the wrong scheme', async () => {
    const { result } = renderHook(() => useLoginActions());
    await expect(result.current.bunker('https://bunker.example')).rejects.toThrow('must start with bunker://');
    expect(mocks.fromBunkerURI).not.toHaveBeenCalled();
  });

  it('connects a bunker signer, opens the auth URL and persists the URI', async () => {
    const signer = { getPublicKey: vi.fn().mockResolvedValue(PUBKEY) };
    mocks.fromBunkerURI.mockImplementation(
      async (_uri: string, options: { onAuth: (url: string) => Promise<void> }) => {
        await options.onAuth('https://auth.example');
        return signer;
      }
    );
    const { result } = renderHook(() => useLoginActions());

    await result.current.bunker('bunker://remote');

    expect(mocks.fromBunkerURI).toHaveBeenCalledWith('bunker://remote', expect.any(Object));
    expect(window.open).toHaveBeenCalledWith('https://auth.example', 'auth', 'width=600,height=600');
    expect(mocks.NostrConnectAccount).toHaveBeenCalledWith(PUBKEY, signer);
    expect(mocks.accountManager.addAccount).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }));
    expect(mocks.accountManager.setActive).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }));
    expect(mocks.saveAccountToStorage).toHaveBeenCalledWith(
      expect.objectContaining({ pubkey: PUBKEY }),
      'bunker',
      'bunker://remote'
    );
    expect(mocks.saveActiveAccount).toHaveBeenCalledWith(PUBKEY);
  });

  it('propagates a bunker connection failure without persisting', async () => {
    mocks.fromBunkerURI.mockRejectedValue(new Error('timeout'));
    const { result } = renderHook(() => useLoginActions());

    await expect(result.current.bunker('bunker://remote')).rejects.toThrow('timeout');
    expect(mocks.accountManager.addAccount).not.toHaveBeenCalled();
    expect(mocks.saveAccountToStorage).not.toHaveBeenCalled();
  });
});

describe('useLoginActions.nsec', () => {
  it('rejects empty keys and unknown formats', async () => {
    const { result } = renderHook(() => useLoginActions());

    await expect(result.current.nsec('  ')).rejects.toThrow('Private key is required');
    await expect(result.current.nsec('npub1abc')).rejects.toThrow('Unknown private key format');
    expect(mocks.fromKey).not.toHaveBeenCalled();
  });

  it('rejects malformed nsec values with a clear error', async () => {
    const { result } = renderHook(() => useLoginActions());

    await expect(result.current.nsec('nsec1notvalid')).rejects.toThrow('Failed to decode nsec');
    expect(mocks.fromKey).not.toHaveBeenCalled();
  });

  it('decodes a valid nsec and persists a keyless entry', async () => {
    const raw = new Uint8Array(32).fill(7);
    const nsec = nip19.nsecEncode(raw);
    const { result } = renderHook(() => useLoginActions());

    await result.current.nsec(nsec);

    expect(mocks.fromKey).toHaveBeenCalledWith(raw);
    expect(mocks.accountManager.addAccount).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }));
    expect(mocks.accountManager.setActive).toHaveBeenCalled();
    expect(mocks.saveAccountToStorage).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }), 'nsec');
    expect(mocks.saveActiveAccount).toHaveBeenCalledWith(PUBKEY);
  });

  it('prompts for a password, decrypts an ncryptsec key and logs in', async () => {
    const decrypted = new Uint8Array(32).fill(9);
    mocks.promptPassword.mockResolvedValue('correct horse');
    mocks.decrypt.mockReturnValue(decrypted);
    const { result } = renderHook(() => useLoginActions());

    await result.current.nsec('ncryptsec1encrypted');

    expect(mocks.promptPassword).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Encrypted private key', confirmLabel: 'Decrypt' })
    );
    expect(mocks.decrypt).toHaveBeenCalledWith('ncryptsec1encrypted', 'correct horse');
    expect(mocks.fromKey).toHaveBeenCalledWith(decrypted);
    expect(mocks.saveAccountToStorage).toHaveBeenCalledWith(expect.objectContaining({ pubkey: PUBKEY }), 'nsec');
  });

  it('aborts encrypted-key login when the password prompt is cancelled', async () => {
    mocks.promptPassword.mockResolvedValue(null);
    const { result } = renderHook(() => useLoginActions());

    await expect(result.current.nsec('ncryptsec1encrypted')).rejects.toThrow('Password is required');
    expect(mocks.decrypt).not.toHaveBeenCalled();
    expect(mocks.fromKey).not.toHaveBeenCalled();
    expect(mocks.accountManager.addAccount).not.toHaveBeenCalled();
  });
});

describe('useLoginActions.logout', () => {
  it('does nothing without a target or active account', () => {
    const { result } = renderHook(() => useLoginActions());
    result.current.logout();
    expect(mocks.removeAccountFromStorage).not.toHaveBeenCalled();
    expect(mocks.accountManager.clearActive).not.toHaveBeenCalled();
  });

  it('removes the active account from storage and the manager, then clears active', () => {
    const account = { pubkey: PUBKEY };
    mocks.accountManager.accounts.push(account);
    mocks.accountManager.active = account;
    const { result } = renderHook(() => useLoginActions());

    result.current.logout();

    expect(mocks.removeAccountFromStorage).toHaveBeenCalledWith(PUBKEY);
    expect(mocks.accountManager.removeAccount).toHaveBeenCalledWith(account);
    expect(mocks.accountManager.clearActive).toHaveBeenCalledOnce();
  });

  it('removes a non-active account without clearing the active one', () => {
    const other = { pubkey: OTHER_PUBKEY };
    mocks.accountManager.accounts.push(other);
    mocks.accountManager.active = { pubkey: PUBKEY };
    const { result } = renderHook(() => useLoginActions());

    result.current.logout(OTHER_PUBKEY);

    expect(mocks.removeAccountFromStorage).toHaveBeenCalledWith(OTHER_PUBKEY);
    expect(mocks.accountManager.removeAccount).toHaveBeenCalledWith(other);
    expect(mocks.accountManager.clearActive).not.toHaveBeenCalled();
  });

  it('does not touch storage when the account is not in the manager', () => {
    mocks.accountManager.active = { pubkey: PUBKEY };
    const { result } = renderHook(() => useLoginActions());

    result.current.logout(PUBKEY);

    expect(mocks.removeAccountFromStorage).not.toHaveBeenCalled();
    expect(mocks.accountManager.removeAccount).not.toHaveBeenCalled();
    expect(mocks.accountManager.clearActive).toHaveBeenCalledOnce();
  });
});
