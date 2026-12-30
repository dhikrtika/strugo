import * as ExpoCrypto from 'expo-crypto';

import { isValidCalendarDate } from '../utils/date';
import { isUuid } from '../utils/uuid';
import { isNonEmptyString, isRecord } from './apiErrors';
import {
  MAX_EXPENSE_AMOUNT,
  MAX_MERCHANT_LENGTH,
  MIN_EXPENSE_AMOUNT,
  type CreateManualExpensePayload,
} from './expenseApi';
import {
  type SecureStoreAdapter,
  type SecureStoreWriteOptions,
} from './sessionStorage';

export const PENDING_MANUAL_EXPENSE_STORAGE_KEY =
  'strugo.expense.pending_manual';

const DEFAULT_PENDING_LOAD_ERROR_MESSAGE =
  'Gagal membaca catatan manual yang tersimpan di HP. Coba lagi untuk memastikan tidak ada data ganda.';

export type PendingManualExpenseLoadResult =
  | {
      readonly ok: true;
      readonly payload: CreateManualExpensePayload | null;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface PendingManualExpenseLoadOptions {
  readonly signal?: AbortSignal;
}

export interface PendingManualExpenseStorage {
  readonly load: (
    accountKey: string,
    options?: PendingManualExpenseLoadOptions
  ) => Promise<PendingManualExpenseLoadResult>;
  readonly save: (
    accountKey: string,
    payload: CreateManualExpensePayload
  ) => Promise<void>;
  readonly clear: () => Promise<boolean>;
}

interface PersistedPendingManualExpenseRecord {
  readonly accountKey: string;
  readonly payload: CreateManualExpensePayload;
}

const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;

async function digestSha256Hex(normalized: string): Promise<string> {
  if (typeof ExpoCrypto.digestStringAsync === 'function') {
    try {
      const nativeDigest = await ExpoCrypto.digestStringAsync(
        ExpoCrypto.CryptoDigestAlgorithm.SHA256,
        normalized
      );
      if (
        typeof nativeDigest === 'string' &&
        HEX_SHA256_PATTERN.test(nativeDigest.trim())
      ) {
        return nativeDigest.trim().toLowerCase();
      }
    } catch {
      // Fall back to Web Crypto SubtleCrypto in non-native runtimes such as Jest.
    }
  }

  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    const encoded = new TextEncoder().encode(normalized);
    const digestBuffer = await subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digestBuffer), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
  }

  throw new Error('SHA-256 digest is unavailable in this runtime.');
}

/**
 * Derives a deterministic, non-reversible account binding key via SHA-256
 * (`expo-crypto` on native, Web Crypto fallback in Jest) so persisted pending
 * manual expenses are isolated per account without duplicating raw session
 * tokens inside storage JSON.
 */
export async function derivePendingExpenseAccountKey(
  accountIdentifier: string
): Promise<string> {
  const normalized = accountIdentifier.trim();
  if (normalized.length === 0) {
    return '';
  }

  const digest = await digestSha256Hex(normalized);
  return `acct:${digest}`;
}

function getSecureWriteOptions(
  store: SecureStoreAdapter
): SecureStoreWriteOptions | undefined {
  return store.WHEN_UNLOCKED_THIS_DEVICE_ONLY !== undefined
    ? { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
    : undefined;
}

function loadNativeSecureStore(): SecureStoreAdapter | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-secure-store') as Partial<SecureStoreAdapter>;
    if (
      typeof mod.getItemAsync === 'function' &&
      typeof mod.setItemAsync === 'function' &&
      typeof mod.deleteItemAsync === 'function'
    ) {
      return {
        getItemAsync: mod.getItemAsync,
        setItemAsync: mod.setItemAsync,
        deleteItemAsync: mod.deleteItemAsync,
        ...(typeof mod.WHEN_UNLOCKED_THIS_DEVICE_ONLY === 'number'
          ? {
              WHEN_UNLOCKED_THIS_DEVICE_ONLY:
                mod.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
            }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function parsePendingManualExpensePayload(
  value: unknown
): CreateManualExpensePayload | null {
  if (!isRecord(value)) {
    return null;
  }

  const { request_id, amount, merchant, spent_on } = value;
  const validAmount =
    typeof amount === 'number' &&
    Number.isInteger(amount) &&
    amount >= MIN_EXPENSE_AMOUNT &&
    amount <= MAX_EXPENSE_AMOUNT;

  if (
    !isNonEmptyString(request_id) ||
    !isUuid(request_id.trim()) ||
    !validAmount ||
    !isNonEmptyString(merchant) ||
    typeof spent_on !== 'string' ||
    !isValidCalendarDate(spent_on.trim())
  ) {
    return null;
  }

  const trimmedMerchant = merchant.trim();
  const merchantCodePoints = Array.from(trimmedMerchant).length;
  if (merchantCodePoints < 1 || merchantCodePoints > MAX_MERCHANT_LENGTH) {
    return null;
  }

  return {
    request_id: request_id.trim(),
    amount,
    merchant: trimmedMerchant,
    spent_on: spent_on.trim(),
  };
}

function parsePersistedRecord(
  value: unknown
): PersistedPendingManualExpenseRecord | null {
  if (!isRecord(value) || !isNonEmptyString(value.accountKey)) {
    return null;
  }

  const payload = parsePendingManualExpensePayload(value.payload);
  if (!payload) {
    return null;
  }

  return {
    accountKey: value.accountKey.trim(),
    payload,
  };
}

async function clearRawStorage(
  store: SecureStoreAdapter | null
): Promise<boolean> {
  if (!store) {
    return false;
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await store.deleteItemAsync(PENDING_MANUAL_EXPENSE_STORAGE_KEY);
      return true;
    } catch {
      // Retry once before falling back to an empty-string overwrite.
    }
  }

  try {
    const secureOptions = getSecureWriteOptions(store);
    if (secureOptions) {
      await store.setItemAsync(
        PENDING_MANUAL_EXPENSE_STORAGE_KEY,
        '',
        secureOptions
      );
    } else {
      await store.setItemAsync(PENDING_MANUAL_EXPENSE_STORAGE_KEY, '');
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates a secure-storage manager for pending manual expenses.
 * Writes (`save` and `clear`) execute in strict FIFO order on a dedicated write
 * queue, while `load` only waits for pending writes so a retry is never blocked
 * behind an earlier hung native `getItemAsync` call. Generation and write-epoch
 * guards prevent stale or aborted reads from ever wiping newer storage state.
 */
export function createPendingManualExpenseStorage(
  store: SecureStoreAdapter | null = loadNativeSecureStore()
): PendingManualExpenseStorage {
  let writeQueue: Promise<unknown> = Promise.resolve();
  let writeEpoch = 0;
  let loadGeneration = 0;
  let needsPendingClear = false;

  const enqueueWrite = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = writeQueue.then(operation, operation);
    writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  return {
    load: async (
      accountKey: string,
      options?: PendingManualExpenseLoadOptions
    ): Promise<PendingManualExpenseLoadResult> => {
      loadGeneration += 1;
      const myLoadGen = loadGeneration;

      const isStaleOrAborted = (expectedWriteEpoch?: number): boolean =>
        Boolean(options?.signal?.aborted) ||
        myLoadGen !== loadGeneration ||
        (expectedWriteEpoch !== undefined && expectedWriteEpoch !== writeEpoch);

      const pendingWrites = writeQueue;
      await pendingWrites;

      if (isStaleOrAborted()) {
        return { ok: true, payload: null };
      }

      if (needsPendingClear) {
        const expectedEpoch = writeEpoch;
        await enqueueWrite(async () => {
          if (!needsPendingClear || expectedEpoch !== writeEpoch) {
            return;
          }
          const cleared = await clearRawStorage(store);
          if (cleared) {
            needsPendingClear = false;
          }
        });
        return { ok: true, payload: null };
      }

      const myWriteEpoch = writeEpoch;
      const normalizedKey = accountKey.trim();
      if (!store || normalizedKey.length === 0) {
        return { ok: true, payload: null };
      }

      let raw: string | null;
      try {
        raw = await store.getItemAsync(PENDING_MANUAL_EXPENSE_STORAGE_KEY);
      } catch {
        // Never wipe storage on transient read failure (e.g. locked keystore).
        return {
          ok: false,
          message: DEFAULT_PENDING_LOAD_ERROR_MESSAGE,
        };
      }

      if (isStaleOrAborted(myWriteEpoch)) {
        return { ok: true, payload: null };
      }

      if (typeof raw !== 'string') {
        return { ok: true, payload: null };
      }

      const trimmed = raw.trim();
      if (trimmed.length === 0) {
        return { ok: true, payload: null };
      }

      const clearIfUnchanged = async (): Promise<void> => {
        await enqueueWrite(async () => {
          if (isStaleOrAborted(myWriteEpoch)) {
            return false;
          }
          return clearRawStorage(store);
        });
      };

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(trimmed);
      } catch {
        await clearIfUnchanged();
        return { ok: true, payload: null };
      }

      const record = parsePersistedRecord(parsedJson);
      if (!record || record.accountKey !== normalizedKey) {
        await clearIfUnchanged();
        return { ok: true, payload: null };
      }

      return { ok: true, payload: record.payload };
    },

    save: (accountKey: string, payload: CreateManualExpensePayload) => {
      writeEpoch += 1;
      loadGeneration += 1;
      return enqueueWrite(async () => {
        const normalizedKey = accountKey.trim();
        const validatedPayload = parsePendingManualExpensePayload(payload);
        if (normalizedKey.length === 0 || !validatedPayload) {
          throw new Error('Invalid pending manual expense payload.');
        }

        if (!store) {
          throw new Error(
            'Secure storage is unavailable for saving pending manual expense.'
          );
        }

        const serialized = JSON.stringify({
          accountKey: normalizedKey,
          payload: validatedPayload,
        });
        const secureOptions = getSecureWriteOptions(store);

        if (secureOptions) {
          await store.setItemAsync(
            PENDING_MANUAL_EXPENSE_STORAGE_KEY,
            serialized,
            secureOptions
          );
        } else {
          await store.setItemAsync(
            PENDING_MANUAL_EXPENSE_STORAGE_KEY,
            serialized
          );
        }

        needsPendingClear = false;
      });
    },

    clear: () => {
      writeEpoch += 1;
      loadGeneration += 1;
      return enqueueWrite(async () => {
        const cleared = await clearRawStorage(store);
        needsPendingClear = store !== null && !cleared;
        return cleared;
      });
    },
  };
}

let cachedDefaultStorage: PendingManualExpenseStorage | null = null;

export function getDefaultPendingManualExpenseStorage(): PendingManualExpenseStorage {
  if (!cachedDefaultStorage) {
    cachedDefaultStorage = createPendingManualExpenseStorage();
  }
  return cachedDefaultStorage;
}
