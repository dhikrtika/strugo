export const SESSION_STORAGE_KEY = 'strugo.auth.session';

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

function isValidIsoTimestamp(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return false;
  }

  return Number.isFinite(Date.parse(trimmed));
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
    !isValidIsoTimestamp(kedaluwarsa_pada)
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
  const expiresAtMs = Date.parse(session.kedaluwarsa_pada);
  if (!Number.isFinite(expiresAtMs)) {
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
    throw new Error('Data sesi tidak valid untuk disimpan.');
  }

  if (!store) {
    throw new Error(
      'Penyimpanan aman perangkat tidak tersedia untuk menyimpan sesi.'
    );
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
 * Swallows storage deletion errors so logout never stalls.
 */
export async function clearSession(
  store: SecureStoreAdapter | null = loadNativeSecureStore()
): Promise<void> {
  if (!store) {
    return;
  }

  try {
    await store.deleteItemAsync(SESSION_STORAGE_KEY);
  } catch {
    // Ignore secure store deletion failures so local sign-out always completes.
  }
}
