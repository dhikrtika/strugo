export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

/**
 * Exact allowlist of documented error codes from docs/api.md.
 * Any unrecognized error code must ignore raw server `pesan` and fall back to
 * a generic Indonesian error message.
 */
export const KNOWN_API_ERROR_CODES = new Set<string>([
  'login_google_gagal',
  'sesi_tidak_berlaku',
  'tidak_ditemukan',
  'metode_tidak_didukung',
  'mungkin_dobel',
  'nominal_tidak_terbaca',
  'isian_tidak_valid',
  'kesalahan_server',
]);

export type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface ParsedApiError {
  readonly code: string;
  readonly message: string;
  readonly isKnownCode: boolean;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

export type ReadBodyResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly aborted: boolean };

export interface RequestAbortScope {
  readonly signal: AbortSignal;
  readonly didTimeout: () => boolean;
  readonly didExternalAbort: () => boolean;
  readonly cleanup: () => void;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function parseApiError(value: unknown): ParsedApiError | null {
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }

  const { kode, pesan, isian } = value.error;
  if (!isNonEmptyString(kode) || typeof pesan !== 'string') {
    return null;
  }

  const normalizedCode = kode.trim();
  const isKnownCode = KNOWN_API_ERROR_CODES.has(normalizedCode);

  let fieldErrors: Record<string, string> | undefined;
  if (isRecord(isian)) {
    fieldErrors = {};
    for (const [key, fieldMessage] of Object.entries(isian)) {
      if (typeof fieldMessage === 'string' && fieldMessage.trim().length > 0) {
        fieldErrors[key] = fieldMessage.trim();
      }
    }
  }

  return {
    code: normalizedCode,
    message: pesan.trim(),
    isKnownCode,
    ...(fieldErrors && Object.keys(fieldErrors).length > 0
      ? { fieldErrors }
      : {}),
  };
}

/**
 * Returns the server error message only when the error code is in the
 * documented docs/api.md allowlist and the message is non-empty.
 */
export function getTrustedApiErrorMessage(
  apiError: ParsedApiError | null
): string | null {
  return apiError && apiError.isKnownCode && apiError.message.length > 0
    ? apiError.message
    : null;
}

/**
 * Creates a combined AbortController that aborts either after timeoutMs or when
 * an optional caller-provided AbortSignal fires. Always call cleanup() in finally.
 */
export function createRequestAbortScope(
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
  externalSignal?: AbortSignal
): RequestAbortScope {
  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;

  const handleExternalAbort = () => {
    externallyAborted = true;
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      externallyAborted = true;
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', handleExternalAbort, {
        once: true,
      });
    }
  }

  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    didExternalAbort: () =>
      externallyAborted || Boolean(externalSignal?.aborted),
    cleanup: () => {
      clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', handleExternalAbort);
      }
    },
  };
}

/**
 * Reads and parses a JSON response body while honoring AbortSignal so stalled
 * body reads terminate cleanly when the timeout or caller signal aborts.
 */
export async function readResponseJsonWithAbort(
  response: Response,
  signal: AbortSignal
): Promise<ReadBodyResult> {
  if (signal.aborted) {
    return { ok: false, aborted: true };
  }

  let onAbort: (() => void) | null = null;
  const abortPromise = new Promise<ReadBodyResult>((resolve) => {
    onAbort = () => {
      resolve({ ok: false, aborted: true });
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

  const bodyPromise: Promise<ReadBodyResult> = (async () => {
    try {
      const parsed =
        typeof response.text === 'function'
          ? JSON.parse(await response.text())
          : await response.json();
      return { ok: true, value: parsed };
    } catch {
      return { ok: false, aborted: signal.aborted };
    }
  })();

  try {
    return await Promise.race([bodyPromise, abortPromise]);
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
