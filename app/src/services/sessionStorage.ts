import {
  isValidStrictIsoTimestamp,
  parseStrictIsoTimestampMs,
} from '../utils/date';

export const SESSION_STORAGE_KEY = 'strugo.auth.session';

/**
 * Persisted authentication session matching the docs/api.md POST /v1/auth/google
 * JSON wire contract (`token`, `kedaluwarsa_pada`).
 */
export interface AuthSession {
  readonly token: string;
  readonly kedaluwarsa_pada: string;
}

export interface SecureStoreAdapter {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
  readonly deleteItemAsync: (key: string) => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseAuthSession(value: unknown): AuthSession | null {
  if (!isRecord(value)) {
    return null;
  }

  const { token, kedaluwarsa_pada } = value;
  if (
    typeof token !== 'string' ||
    token.trim().length === 0 ||
    typeof kedaluwarsa_pada !== 'string' ||
    !isValidStrictIsoTimestamp(kedaluwarsa_pada)
  ) {
    return null;
  }

  return {
    token: token.trim(),
    kedaluwarsa_pada: kedaluwarsa_pada.trim(),
  };
}

export function isSessionExpired(
  session: AuthSession,
  nowMs: number = Date.now()
): boolean {
  const expiresAtMs = parseStrictIsoTimestampMs(session.kedaluwarsa_pada);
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
    await clearSession(store);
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

  await store.setItemAsync(
    SESSION_STORAGE_KEY,
    JSON.stringify({
      token: validated.token,
      kedaluwarsa_pada: validated.kedaluwarsa_pada,
    })
  );
}

/**
 * Removes any persisted server session from encrypted device storage.
 * Retries once on failure and returns whether deletion succeeded.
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
      // Retry once before returning false so transient Keystore errors do not strand a session.
    }
  }

  return false;
}
