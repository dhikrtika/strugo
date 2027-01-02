import {
  clearSession,
  isSessionExpired,
  loadSession,
  parseAuthSession,
  saveSession,
  SESSION_STORAGE_KEY,
  type AuthSession,
  type SecureStoreAdapter,
  type SecureStoreWriteOptions,
} from './sessionStorage';

const FAKE_SESSION: AuthSession = {
  token: 'sample-random-session-token',
  expires_at: '2027-01-27T05:00:00Z',
};

function createMemoryStore(
  initialValue: string | null = null,
  extra: Pick<SecureStoreAdapter, 'WHEN_UNLOCKED_THIS_DEVICE_ONLY'> = {}
): SecureStoreAdapter & {
  readonly getItemAsync: jest.Mock<Promise<string | null>, [string]>;
  readonly setItemAsync: jest.Mock<
    Promise<void>,
    [string, string, SecureStoreWriteOptions?]
  >;
  readonly deleteItemAsync: jest.Mock<Promise<void>, [string]>;
} {
  let storedValue = initialValue;

  return {
    ...extra,
    getItemAsync: jest.fn(async (_key: string) => storedValue),
    setItemAsync: jest.fn(
      async (
        _key: string,
        value: string,
        _options?: SecureStoreWriteOptions
      ) => {
        storedValue = value;
      }
    ),
    deleteItemAsync: jest.fn(async (_key: string) => {
      storedValue = null;
    }),
  };
}

describe('sessionStorage', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('saves, loads, and clears a session via secure storage without logging tokens', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const store = createMemoryStore();

    await saveSession(FAKE_SESSION, store);
    expect(store.setItemAsync).toHaveBeenCalledWith(
      SESSION_STORAGE_KEY,
      JSON.stringify(FAKE_SESSION)
    );

    const loaded = await loadSession(store);
    expect(loaded).toEqual(FAKE_SESSION);

    await expect(clearSession(store)).resolves.toBe(true);
    expect(store.deleteItemAsync).toHaveBeenCalledWith(SESSION_STORAGE_KEY);
    expect(await loadSession(store)).toBeNull();

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('returns null when no session is stored', async () => {
    const store = createMemoryStore(null);

    await expect(loadSession(store)).resolves.toBeNull();
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('clears malformed JSON safely and returns null', async () => {
    const store = createMemoryStore('{broken-json');

    await expect(loadSession(store)).resolves.toBeNull();
    expect(store.deleteItemAsync).toHaveBeenCalledWith(SESSION_STORAGE_KEY);
  });

  it('clears sessions with blank tokens or invalid timestamps', async () => {
    const missingTokenStore = createMemoryStore(
      JSON.stringify({ token: '   ', expires_at: '2027-01-27T05:00:00Z' })
    );
    await expect(loadSession(missingTokenStore)).resolves.toBeNull();
    expect(missingTokenStore.deleteItemAsync).toHaveBeenCalledWith(
      SESSION_STORAGE_KEY
    );

    const badDateStore = createMemoryStore(
      JSON.stringify({
        token: 'sample-random-session-token',
        expires_at: 'not-a-timestamp',
      })
    );
    await expect(loadSession(badDateStore)).resolves.toBeNull();
    expect(badDateStore.deleteItemAsync).toHaveBeenCalledWith(
      SESSION_STORAGE_KEY
    );
  });

  it('strictly validates ISO-8601 expires_at with explicit timezone and real calendar dates', () => {
    expect(
      parseAuthSession({
        token: 'sample-token',
        expires_at: '2027-01-27T05:00:00Z',
      })
    ).toEqual({
      token: 'sample-token',
      expires_at: '2027-01-27T05:00:00Z',
    });

    expect(
      parseAuthSession({
        token: 'sample-token',
        expires_at: '2027-01-27T12:00:00.123456+07:00',
      })
    ).toEqual({
      token: 'sample-token',
      expires_at: '2027-01-27T12:00:00.123456+07:00',
    });

    expect(
      parseAuthSession({
        token: 'sample-token',
        expires_at: '2028-02-29T00:00:00Z',
      })
    ).not.toBeNull();

    const invalidTimestamps = [
      '2026-02-31T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2025-02-29T00:00:00Z',
      '2027-01-01T00:00:00',
      '2027-01-01',
      '2027-01-01 00:00:00Z',
      '2027-01-01T24:00:00Z',
      '2027-01-01T00:60:00Z',
      '2027-01-01T00:00:00+24:00',
      '2027-01-01T00:00:00+07:60',
    ];

    for (const invalidTimestamp of invalidTimestamps) {
      expect(
        parseAuthSession({
          token: 'sample-token',
          expires_at: invalidTimestamp,
        })
      ).toBeNull();
    }
  });

  it('preserves stored sessions when SecureStore reads fail and returns null', async () => {
    const store = createMemoryStore(JSON.stringify(FAKE_SESSION));
    store.getItemAsync.mockRejectedValueOnce(new Error('Keystore error'));

    await expect(loadSession(store)).resolves.toBeNull();
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
    await expect(loadSession(store)).resolves.toEqual(FAKE_SESSION);
  });

  it('evaluates session expiry accurately across UTC, explicit offsets, and invalid timestamps', () => {
    const beforeExpiry = Date.parse('2026-12-28T05:00:00Z');
    const exactExpiry = Date.parse('2027-01-27T05:00:00Z');
    const afterExpiry = Date.parse('2027-01-28T05:00:00Z');

    expect(isSessionExpired(FAKE_SESSION, beforeExpiry)).toBe(false);
    expect(isSessionExpired(FAKE_SESSION, exactExpiry)).toBe(true);
    expect(isSessionExpired(FAKE_SESSION, afterExpiry)).toBe(true);

    // 12:00+07:00 equals 05:00Z.
    const wibSession: AuthSession = {
      token: 'sample-token',
      expires_at: '2027-01-27T12:00:00+07:00',
    };
    expect(isSessionExpired(wibSession, exactExpiry - 1)).toBe(false);
    expect(isSessionExpired(wibSession, exactExpiry)).toBe(true);

    expect(
      isSessionExpired(
        { token: 'sample-token', expires_at: '2027-01-27T05:00:00' },
        beforeExpiry
      )
    ).toBe(true);
    expect(
      isSessionExpired(
        { token: 'sample-token', expires_at: '2026-02-31T00:00:00Z' },
        beforeExpiry
      )
    ).toBe(true);
  });

  it('rejects saving an invalid session payload', async () => {
    const store = createMemoryStore();

    await expect(
      saveSession(
        { token: '', expires_at: '2027-01-27T05:00:00Z' },
        store
      )
    ).rejects.toThrow(/invalid session/i);
    expect(store.setItemAsync).not.toHaveBeenCalled();

    await expect(
      saveSession(
        { token: 'sample-token', expires_at: '2027-01-01T00:00:00' },
        store
      )
    ).rejects.toThrow(/invalid session/i);
    expect(store.setItemAsync).not.toHaveBeenCalled();
  });

  it('retries clearSession() once when deleteItemAsync fails and succeeds on the retry', async () => {
    const store = createMemoryStore(JSON.stringify(FAKE_SESSION));
    store.deleteItemAsync
      .mockRejectedValueOnce(new Error('Transient Keystore failure'))
      .mockResolvedValueOnce(undefined);

    await expect(clearSession(store)).resolves.toBe(true);
    expect(store.deleteItemAsync).toHaveBeenCalledTimes(2);
    expect(store.deleteItemAsync).toHaveBeenNthCalledWith(
      1,
      SESSION_STORAGE_KEY
    );
    expect(store.deleteItemAsync).toHaveBeenNthCalledWith(
      2,
      SESSION_STORAGE_KEY
    );
  });

  it('passes WHEN_UNLOCKED_THIS_DEVICE_ONLY keychainAccessible option when available on the store', async () => {
    const store = createMemoryStore(null, {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
    });

    await saveSession(FAKE_SESSION, store);
    expect(store.setItemAsync).toHaveBeenCalledWith(
      SESSION_STORAGE_KEY,
      JSON.stringify(FAKE_SESSION),
      { keychainAccessible: 5 }
    );
  });

  it('falls back to overwriting the key with an empty string when deleteItemAsync fails twice, and loadSession treats empty string as null', async () => {
    const store = createMemoryStore(JSON.stringify(FAKE_SESSION), {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
    });
    store.deleteItemAsync
      .mockRejectedValueOnce(new Error('First delete failed'))
      .mockRejectedValueOnce(new Error('Second delete failed'));

    await expect(clearSession(store)).resolves.toBe(true);
    expect(store.deleteItemAsync).toHaveBeenCalledTimes(2);
    expect(store.setItemAsync).toHaveBeenCalledWith(SESSION_STORAGE_KEY, '', {
      keychainAccessible: 5,
    });

    await expect(loadSession(store)).resolves.toBeNull();
    expect(store.deleteItemAsync).toHaveBeenCalledTimes(2);
  });

  it('returns false without throwing when both deleteItemAsync attempts and empty-string overwrite fail', async () => {
    const store = createMemoryStore(JSON.stringify(FAKE_SESSION));
    store.deleteItemAsync
      .mockRejectedValueOnce(new Error('First delete failed'))
      .mockRejectedValueOnce(new Error('Second delete failed'));
    store.setItemAsync.mockRejectedValueOnce(new Error('Overwrite failed'));

    await expect(clearSession(store)).resolves.toBe(false);
    expect(store.deleteItemAsync).toHaveBeenCalledTimes(2);
    expect(store.setItemAsync).toHaveBeenCalledWith(SESSION_STORAGE_KEY, '');
  });
});
