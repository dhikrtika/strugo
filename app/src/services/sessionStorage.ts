import {
  isValidStrictIsoTimestamp,
  parseStrictIsoTimestampMs,
} from '../utils/date';

export const SESSION_STORAGE_KEY = 'strugo.auth.session';

/**
 * Persisted authentication session matching the docs/api.md POST /v1/auth/google
 * JSON wire contract (`token`, `expires_at`).
 */
export interface AuthSession {
  readonly token: string;
  readonly expires_at: string;
}

export interface SecureStoreWriteOptions {
  readonly keychainAccessible?: number;
}

export interface SecureStoreAdapter {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (
    key: string,
    value: string,
    options?: SecureStoreWriteOptions
  ) => Promise<void>;
  readonly deleteItemAsync: (key: string) => Promise<void>;
  readonly WHEN_UNLOCKED_THIS_DEVICE_ONLY?: number;
}

function getSecureWriteOptions(
  store: SecureStoreAdapter
): SecureStoreWriteOptions | undefined {
  return store.WHEN_UNLOCKED_THIS_DEVICE_ONLY !== undefined
    ? { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseAuthSession(value: unknown): AuthSession | null {
  if (!isRecord(value)) {
    return null;
  }

  const { token, expires_at } = value;
  if (
    typeof token !== 'string' ||
    token.trim().length === 0 ||
    typeof expires_at !== 'string' ||
    !isValidStrictIsoTimestamp(expires_at)
  ) {
    return null;
  }

  return {
    token: token.trim(),
    expires_at: expires_at.trim(),
  };
}

export function isSessionExpired(
  session: AuthSession,
  nowMs: number = Date.now()
): boolean {
  const expiresAtMs = parseStrictIsoTimestampMs(session.expires_at);
  if (expiresAtMs === null) {
    return true;
  }

  return expiresAtMs <= nowMs;
}

function loadNativeSecureStore(): SecureStoreAdapter | null {
  try {
    // Lazy require avoids crashing non-native environments at import time and keeps Jest mocking clean.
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

/**
 * Loads the persisted server session from encrypted device storage.
 * Corrupt or malformed payloads are cleared gracefully without logging sensitive values.
 */
export async function loadSession(
  store: SecureStoreAdapter | null = loadNativeSecureStore()
): Promise<AuthSession | null> {
  if (!store) {
    return null;
  }

  let raw: string | null;
  try {
    raw = await store.getItemAsync(SESSION_STORAGE_KEY);
  } catch {
    await clearSession(store);
    return null;
  }

  if (raw === null) {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch {
    await clearSession(store);
    return null;
  }

  const session = parseAuthSession(parsedJson);
  if (!session) {
    await clearSession(store);
    return null;
  }

  return session;
}

/**
 * Persists the server session exclusively in encrypted device storage via expo-secure-store.
 * Never logs the token.
 */
export async function saveSession(
  session: AuthSession,
  store: SecureStoreAdapter | null = loadNativeSecureStore()
): Promise<void> {
  const validated = parseAuthSession(session);
  if (!validated) {
    throw new Error('Invalid session payload cannot be saved.');
  }

  if (!store) {
    throw new Error('Secure storage is unavailable for saving the session.');
  }

  const serialized = JSON.stringify({
    token: validated.token,
    expires_at: validated.expires_at,
  });
  const secureOptions = getSecureWriteOptions(store);

  if (secureOptions) {
    await store.setItemAsync(SESSION_STORAGE_KEY, serialized, secureOptions);
  } else {
    await store.setItemAsync(SESSION_STORAGE_KEY, serialized);
  }
}

/**
 * Removes any persisted server session from encrypted device storage.
 * Retries deleteItemAsync once, then falls back to overwriting the key with an
 * empty string if deletion still fails. Returns false only if both fail.
 */
export async function clearSession(
  store: SecureStoreAdapter | null = loadNativeSecureStore()
): Promise<boolean> {
  if (!store) {
    return false;
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await store.deleteItemAsync(SESSION_STORAGE_KEY);
      return true;
    } catch {
      // Retry once before falling back to an empty-string overwrite.
    }
  }

  try {
    const secureOptions = getSecureWriteOptions(store);
    if (secureOptions) {
      await store.setItemAsync(SESSION_STORAGE_KEY, '', secureOptions);
    } else {
      await store.setItemAsync(SESSION_STORAGE_KEY, '');
    }
    return true;
  } catch {
    return false;
  }
}
