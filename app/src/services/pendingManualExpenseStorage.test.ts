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
});
