import {
  clearSession,
  isSessionExpired,
  loadSession,
  saveSession,
  SESSION_STORAGE_KEY,
  type AuthSession,
  type SecureStoreAdapter,
} from './sessionStorage';

const FAKE_SESSION: AuthSession = {
  token: 'contoh-token-sesi-acak',
  kedaluwarsa_pada: '2027-01-27T05:00:00Z',
};

function createMemoryStore(
  initialValue: string | null = null
): SecureStoreAdapter & {
  readonly getItemAsync: jest.Mock<Promise<string | null>, [string]>;
  readonly setItemAsync: jest.Mock<Promise<void>, [string, string]>;
  readonly deleteItemAsync: jest.Mock<Promise<void>, [string]>;
} {
  let storedValue = initialValue;

  return {
    getItemAsync: jest.fn(async (_key: string) => storedValue),
    setItemAsync: jest.fn(async (_key: string, value: string) => {
      storedValue = value;
    }),
    deleteItemAsync: jest.fn(async (_key: string) => {
      storedValue = null;
    }),
  };
}

describe('sessionStorage', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('menyimpan, memuat, dan menghapus sesi lewat penyimpanan aman tanpa mencatat token ke log', async () => {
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

    await clearSession(store);
    expect(store.deleteItemAsync).toHaveBeenCalledWith(SESSION_STORAGE_KEY);
    expect(await loadSession(store)).toBeNull();

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('mengembalikan null jika belum ada sesi tersimpan', async () => {
    const store = createMemoryStore(null);

    await expect(loadSession(store)).resolves.toBeNull();
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('membersihkan data JSON rusak secara aman dan mengembalikan null', async () => {
    const store = createMemoryStore('{json-rusak');

    await expect(loadSession(store)).resolves.toBeNull();
    expect(store.deleteItemAsync).toHaveBeenCalledWith(SESSION_STORAGE_KEY);
  });

  it('membersihkan objek sesi yang bentuknya tidak valid (token kosong atau tanggal rusak)', async () => {
    const missingTokenStore = createMemoryStore(
      JSON.stringify({ token: '   ', kedaluwarsa_pada: '2027-01-27T05:00:00Z' })
    );
    await expect(loadSession(missingTokenStore)).resolves.toBeNull();
    expect(missingTokenStore.deleteItemAsync).toHaveBeenCalledWith(
      SESSION_STORAGE_KEY
    );

    const badDateStore = createMemoryStore(
      JSON.stringify({
        token: 'contoh-token-sesi-acak',
        kedaluwarsa_pada: 'bukan-tanggal',
      })
    );
    await expect(loadSession(badDateStore)).resolves.toBeNull();
    expect(badDateStore.deleteItemAsync).toHaveBeenCalledWith(
      SESSION_STORAGE_KEY
    );
  });

  it('menangani kegagalan baca dari SecureStore dengan membersihkan dan mengembalikan null', async () => {
    const store = createMemoryStore();
    store.getItemAsync.mockRejectedValueOnce(new Error('Keystore error'));

    await expect(loadSession(store)).resolves.toBeNull();
    expect(store.deleteItemAsync).toHaveBeenCalledWith(SESSION_STORAGE_KEY);
  });

  it('memeriksa masa berlaku sesi lewat isSessionExpired', () => {
    const futureNow = Date.parse('2026-12-28T05:00:00Z');
    const exactExpiry = Date.parse('2027-01-27T05:00:00Z');
    const pastExpiry = Date.parse('2027-01-28T05:00:00Z');

    expect(isSessionExpired(FAKE_SESSION, futureNow)).toBe(false);
    expect(isSessionExpired(FAKE_SESSION, exactExpiry)).toBe(true);
    expect(isSessionExpired(FAKE_SESSION, pastExpiry)).toBe(true);
    expect(
      isSessionExpired(
        { token: 'contoh-token-sesi-acak', kedaluwarsa_pada: 'tidak-valid' },
        futureNow
      )
    ).toBe(true);
  });

  it('menolak penyimpanan sesi yang tidak valid', async () => {
    const store = createMemoryStore();

    await expect(
      saveSession(
        { token: '', kedaluwarsa_pada: '2027-01-27T05:00:00Z' },
        store
      )
    ).rejects.toThrow(/tidak valid/i);
    expect(store.setItemAsync).not.toHaveBeenCalled();
  });
});
