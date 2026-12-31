import { type CreateManualExpensePayload } from './expenseApi';
import {
  createPendingManualExpenseStorage,
  derivePendingExpenseAccountKey,
  PENDING_MANUAL_EXPENSE_STORAGE_KEY,
} from './pendingManualExpenseStorage';
import {
  type SecureStoreAdapter,
  type SecureStoreWriteOptions,
} from './sessionStorage';

const SAMPLE_TOKEN_A = 'sample-session-token-account-a';
const SAMPLE_TOKEN_B = 'sample-session-token-account-b';
const SAMPLE_PAYLOAD: CreateManualExpensePayload = {
  request_id: 'c48e2a19-73d6-4b05-9f8c-1e6a0d5b3f72',
  amount: 25000,
  merchant: 'Fotokopi Kampus',
  spent_on: '2026-12-29',
};

function createMemoryStore(
  initialValue: string | null = null,
  extra: Pick<SecureStoreAdapter, 'WHEN_UNLOCKED_THIS_DEVICE_ONLY'> = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
  }
): SecureStoreAdapter & {
  readonly getItemAsync: jest.Mock<Promise<string | null>, [string]>;
  readonly setItemAsync: jest.Mock<
    Promise<void>,
    [string, string, SecureStoreWriteOptions?]
  >;
  readonly deleteItemAsync: jest.Mock<Promise<void>, [string]>;
  readonly readRaw: () => string | null;
} {
  let storedValue = initialValue;

  return {
    ...extra,
    readRaw: () => storedValue,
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

describe('pendingManualExpenseStorage', () => {
  it('derives deterministic non-reversible account keys asynchronously without storing raw tokens in secure storage', async () => {
    const store = createMemoryStore();
    const storage = createPendingManualExpenseStorage(store);
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);
    const keyB = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_B);

    expect(keyA).toBe(await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A));
    expect(keyA).not.toBe(keyB);
    expect(keyA).not.toContain(SAMPLE_TOKEN_A);
    expect(keyA).toMatch(/^acct:[0-9a-f]{64}$/);

    await storage.save(keyA, SAMPLE_PAYLOAD);

    expect(store.setItemAsync).toHaveBeenCalledWith(
      PENDING_MANUAL_EXPENSE_STORAGE_KEY,
      expect.any(String),
      { keychainAccessible: 5 }
    );
    expect(store.readRaw()).not.toContain(SAMPLE_TOKEN_A);
    expect(await storage.load(keyA)).toEqual({
      ok: true,
      payload: SAMPLE_PAYLOAD,
    });
  });

  it('does NOT clear secure storage when getItemAsync throws a transient read error', async () => {
    const store = createMemoryStore();
    const storage = createPendingManualExpenseStorage(store);
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);

    await storage.save(keyA, SAMPLE_PAYLOAD);
    store.setItemAsync.mockClear();
    store.deleteItemAsync.mockClear();
    store.getItemAsync.mockRejectedValueOnce(new Error('Keystore locked'));

    const failedRead = await storage.load(keyA);
    expect(failedRead.ok).toBe(false);
    if (!failedRead.ok) {
      expect(failedRead.message).toMatch(/Gagal membaca/i);
    }
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
    expect(store.setItemAsync).not.toHaveBeenCalled();

    // Subsequent retry succeeds and recovers the preserved payload.
    expect(await storage.load(keyA)).toEqual({
      ok: true,
      payload: SAMPLE_PAYLOAD,
    });
  });

  it('discards mismatched-account and malformed persisted payloads cleanly when getItemAsync succeeds', async () => {
    const store = createMemoryStore();
    const storage = createPendingManualExpenseStorage(store);
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);
    const keyB = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_B);

    await storage.save(keyA, SAMPLE_PAYLOAD);
    await expect(storage.load(keyB)).resolves.toEqual({
      ok: true,
      payload: null,
    });
    expect(store.deleteItemAsync).toHaveBeenCalledWith(
      PENDING_MANUAL_EXPENSE_STORAGE_KEY
    );

    const badPayloads = [
      '{broken-json',
      JSON.stringify({
        accountKey: keyA,
        payload: { ...SAMPLE_PAYLOAD, request_id: 'not-a-uuid' },
      }),
      JSON.stringify({
        accountKey: keyA,
        payload: { ...SAMPLE_PAYLOAD, amount: 0 },
      }),
      JSON.stringify({
        accountKey: keyA,
        payload: { ...SAMPLE_PAYLOAD, amount: 1_000_000_001 },
      }),
      JSON.stringify({
        accountKey: keyA,
        payload: { ...SAMPLE_PAYLOAD, merchant: '   ' },
      }),
      JSON.stringify({
        accountKey: keyA,
        payload: { ...SAMPLE_PAYLOAD, merchant: `${'A'.repeat(100)}🍜` },
      }),
      JSON.stringify({
        accountKey: keyA,
        payload: { ...SAMPLE_PAYLOAD, spent_on: '2026-02-31' },
      }),
    ];

    for (const badRaw of badPayloads) {
      const badStore = createMemoryStore(badRaw);
      const badStorage = createPendingManualExpenseStorage(badStore);
      await expect(badStorage.load(keyA)).resolves.toEqual({
        ok: true,
        payload: null,
      });
      expect(badStore.deleteItemAsync).toHaveBeenCalledWith(
        PENDING_MANUAL_EXPENSE_STORAGE_KEY
      );
    }
  });

  it('serializes concurrent save, load, and clear operations so older writes cannot race ahead of newer clears', async () => {
    const firstWriteGate: { release: (() => void) | null } = { release: null };
    let storedValue: string | null = null;
    const store: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(async () => storedValue),
      setItemAsync: jest.fn(async (_key, value) => {
        if (!firstWriteGate.release) {
          await new Promise<void>((resolve) => {
            firstWriteGate.release = () => {
              storedValue = value;
              resolve();
            };
          });
        } else {
          storedValue = value;
        }
      }),
      deleteItemAsync: jest.fn(async () => {
        storedValue = null;
      }),
    };

    const storage = createPendingManualExpenseStorage(store);
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);

    const savePromise = storage.save(keyA, SAMPLE_PAYLOAD);
    const clearPromise = storage.clear();
    const loadPromise = storage.load(keyA);

    await Promise.resolve();
    firstWriteGate.release?.();

    await savePromise;
    await expect(clearPromise).resolves.toBe(true);
    await expect(loadPromise).resolves.toEqual({ ok: true, payload: null });
  });

  it('does not block a retry load behind an earlier hung getItemAsync and prevents stale late reads from wiping storage', async () => {
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);
    const keyB = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_B);
    const validRaw = JSON.stringify({
      accountKey: keyA,
      payload: SAMPLE_PAYLOAD,
    });

    const hungReadGate1: {
      resolve: ((value: string | null) => void) | null;
    } = { resolve: null };
    const hungReadGate2: {
      resolve: ((value: string | null) => void) | null;
    } = { resolve: null };
    let storedValue: string | null = validRaw;
    let readCallCount = 0;

    const store: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(() => {
        readCallCount += 1;
        if (readCallCount === 1) {
          return new Promise<string | null>((resolve) => {
            hungReadGate1.resolve = resolve;
          });
        }
        if (readCallCount === 3) {
          return new Promise<string | null>((resolve) => {
            hungReadGate2.resolve = resolve;
          });
        }
        return Promise.resolve(storedValue);
      }),
      setItemAsync: jest.fn(async (_key, value) => {
        storedValue = value;
      }),
      deleteItemAsync: jest.fn(async () => {
        storedValue = null;
      }),
    };

    const storage = createPendingManualExpenseStorage(store);

    // First load hangs forever on getItemAsync.
    const abortController1 = new AbortController();
    const hungLoad1 = storage.load(keyA, { signal: abortController1.signal });
    await Promise.resolve();
    expect(store.getItemAsync).toHaveBeenCalledTimes(1);

    // Second load MUST invoke getItemAsync immediately without waiting behind hungLoad1.
    abortController1.abort();
    const retryLoad = storage.load(keyA);
    await expect(retryLoad).resolves.toEqual({
      ok: true,
      payload: SAMPLE_PAYLOAD,
    });
    expect(store.getItemAsync).toHaveBeenCalledTimes(2);

    // If hungLoad1 later resolves with corrupted JSON, it MUST NOT wipe storage.
    hungReadGate1.resolve?.('{corrupt-json');
    await hungLoad1;
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
    expect(store.setItemAsync).not.toHaveBeenCalled();
    expect(storedValue).toBe(validRaw);

    // Third load hangs without AbortSignal, then a newer load supersedes it;
    // when the stale third load later resolves with a foreign account record, it MUST NOT wipe storage.
    const hungLoad2 = storage.load(keyA);
    await Promise.resolve();
    expect(store.getItemAsync).toHaveBeenCalledTimes(3);

    await expect(storage.load(keyA)).resolves.toEqual({
      ok: true,
      payload: SAMPLE_PAYLOAD,
    });
    expect(store.getItemAsync).toHaveBeenCalledTimes(4);

    hungReadGate2.resolve?.(
      JSON.stringify({ accountKey: keyB, payload: SAMPLE_PAYLOAD })
    );
    await hungLoad2;
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
    expect(store.setItemAsync).not.toHaveBeenCalled();
    expect(storedValue).toBe(validRaw);
  });

  it('does not allow queued corrupt-data cleanup (clearIfUnchanged) to run after a concurrent save() is scheduled', async () => {
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);
    const freshPayload: CreateManualExpensePayload = {
      request_id: '9b1d4e70-2a3c-4f88-9c12-7e6d5c4b3a21',
      amount: 42000,
      merchant: 'Kantin Teknik',
      spent_on: '2026-12-30',
    };

    const corruptReadGate: {
      resolve: ((value: string | null) => void) | null;
    } = { resolve: null };
    let storedValue: string | null = '{corrupt';
    let readCount = 0;

    const store: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(() => {
        readCount += 1;
        if (readCount === 1) {
          return new Promise<string | null>((resolve) => {
            corruptReadGate.resolve = resolve;
          });
        }
        return Promise.resolve(storedValue);
      }),
      setItemAsync: jest.fn(async (_key, value) => {
        storedValue = value;
      }),
      deleteItemAsync: jest.fn(async () => {
        storedValue = null;
      }),
    };

    const storage = createPendingManualExpenseStorage(store);

    // Start load(); wait until getItemAsync has been invoked.
    const loadPromise = storage.load(keyA);
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getItemAsync).toHaveBeenCalledTimes(1);

    // Resolve getItemAsync with corrupt JSON so load() queues clearIfUnchanged onto writeQueue,
    // then schedule save(freshPayload) BEFORE clearIfUnchanged's queued callback executes.
    corruptReadGate.resolve?.('{corrupt');
    await Promise.resolve();
    const savePromise = storage.save(keyA, freshPayload);

    await Promise.all([loadPromise, savePromise]);

    expect(store.deleteItemAsync).not.toHaveBeenCalled();
    expect(await storage.load(keyA)).toEqual({
      ok: true,
      payload: freshPayload,
    });
  });

  it('falls back to overwriting with an empty string when deleteItemAsync fails so a fresh storage instance loads null after restart', async () => {
    const store = createMemoryStore();
    const storage = createPendingManualExpenseStorage(store);
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);

    await storage.save(keyA, SAMPLE_PAYLOAD);
    store.setItemAsync.mockClear();
    store.deleteItemAsync.mockRejectedValue(new Error('Keystore delete failed'));

    await expect(storage.clear()).resolves.toBe(true);
    expect(store.deleteItemAsync).toHaveBeenCalledTimes(2);
    expect(store.setItemAsync).toHaveBeenCalledWith(
      PENDING_MANUAL_EXPENSE_STORAGE_KEY,
      '',
      { keychainAccessible: 5 }
    );
    expect(store.readRaw()).toBe('');

    // Simulate a full app restart with a brand-new storage manager reading the same backing store.
    const restartedStorage = createPendingManualExpenseStorage(store);
    await expect(restartedStorage.load(keyA)).resolves.toEqual({
      ok: true,
      payload: null,
    });
  });

  it('does not resurface a cleared pending expense when both deleteItemAsync and empty-string overwrite fail, and retries clearing on next load', async () => {
    const store = createMemoryStore();
    const storage = createPendingManualExpenseStorage(store);
    const keyA = await derivePendingExpenseAccountKey(SAMPLE_TOKEN_A);
    const freshPayload: CreateManualExpensePayload = {
      request_id: '9b1d4e70-2a3c-4f88-9c12-7e6d5c4b3a21',
      amount: 42000,
      merchant: 'Kantin Teknik',
      spent_on: '2026-12-30',
    };

    await storage.save(keyA, SAMPLE_PAYLOAD);

    // Simulate total transient write failure on clear: both delete and empty-string overwrite reject.
    const originalDelete = store.deleteItemAsync.getMockImplementation();
    const originalSet = store.setItemAsync.getMockImplementation();
    store.deleteItemAsync.mockRejectedValue(new Error('Keystore delete failed'));
    store.setItemAsync.mockRejectedValue(new Error('Keystore write failed'));

    await expect(storage.clear()).resolves.toBe(false);
    expect(store.readRaw()).toContain(SAMPLE_PAYLOAD.request_id);

    // While disk clear is still failing, load() must NOT resurface the already-cleared payload.
    await expect(storage.load(keyA)).resolves.toEqual({
      ok: true,
      payload: null,
    });

    // If a new save() also fails while the deferred clear is pending, the old payload must still not resurface.
    await expect(storage.save(keyA, freshPayload)).rejects.toThrow(
      'Keystore write failed'
    );
    await expect(storage.load(keyA)).resolves.toEqual({
      ok: true,
      payload: null,
    });

    // Once storage recovers, the next load() wipes the stale disk entry so even a fresh instance reads null.
    if (originalDelete) {
      store.deleteItemAsync.mockImplementation(originalDelete);
    }
    if (originalSet) {
      store.setItemAsync.mockImplementation(originalSet);
    }

    await expect(storage.load(keyA)).resolves.toEqual({
      ok: true,
      payload: null,
    });
    expect(store.readRaw()).toBeNull();

    const restartedStorage = createPendingManualExpenseStorage(store);
    await expect(restartedStorage.load(keyA)).resolves.toEqual({
      ok: true,
      payload: null,
    });

    // A subsequent healthy save() works normally again.
    await storage.save(keyA, freshPayload);
    await expect(storage.load(keyA)).resolves.toEqual({
      ok: true,
      payload: freshPayload,
    });
  });
});
