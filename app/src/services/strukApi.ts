import { isValidCalendarDate } from '../utils/date';

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const MIN_EXPENSE_AMOUNT = 1;
export const MAX_EXPENSE_AMOUNT = 1_000_000_000;
export const MAX_MERCHANT_LENGTH = 100;

/**
 * Exact allowlist of documented error codes from docs/api.md.
 * Any unrecognized error code must fall back to a generic Indonesian message.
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

export type ExpenseSource = 'struk' | 'manual';

/**
 * Expense record wire contract returned by POST /v1/struk (201 & 409).
 * Property names match docs/api.md JSON schema verbatim.
 */
export interface ExpenseRecord {
  readonly id: string;
  readonly nominal: number;
  readonly merchant: string | null;
  readonly tanggal: string;
  readonly sumber: ExpenseSource;
  readonly dibuat_pada: string;
}

/**
 * Request body wire contract for POST /v1/struk.
 * Property names match docs/api.md JSON schema verbatim.
 */
export interface SubmitReceiptPayload {
  readonly id_permintaan: string;
  readonly teks: string;
  readonly tanggal_hari_ini: string;
  readonly simpan_walau_mirip: boolean;
}

interface ParsedApiError {
  readonly code: string;
  readonly message: string;
  readonly isKnownCode: boolean;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

export type SubmitReceiptResult =
  | {
      readonly kind: 'saved';
      readonly expense: ExpenseRecord;
    }
  | {
      readonly kind: 'duplicate';
      readonly message: string;
      readonly expense: ExpenseRecord;
    }
  | {
      readonly kind: 'manual_fallback';
      readonly code: 'nominal_tidak_terbaca' | 'isian_tidak_valid';
      readonly message: string;
    }
  | {
      readonly kind: 'validation_error';
      readonly status: 422;
      readonly code: 'isian_tidak_valid';
      readonly message: string;
      readonly retryable: false;
    }
  | {
      readonly kind: 'session_expired';
      readonly message: string;
    }
  | {
      readonly kind: 'timeout';
      readonly message: string;
    }
  | {
      readonly kind: 'aborted';
    }
  | {
      readonly kind: 'network_error';
      readonly message: string;
    }
  | {
      readonly kind: 'server_error';
      readonly status: number;
      readonly code?: string;
      readonly message: string;
      readonly retryable: boolean;
    };

export type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface SubmitReceiptOptions {
  readonly apiUrl: string;
  readonly authToken: string;
  readonly payload: SubmitReceiptPayload;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

const DEFAULT_NETWORK_ERROR_MESSAGE =
  'Tidak ada koneksi internet atau server tidak terjangkau. Coba lagi nanti.';
const DEFAULT_TIMEOUT_ERROR_MESSAGE =
  'Waktu tunggu server habis. Struk mungkin sudah tersimpan atau belum. Coba lagi untuk memastikan.';
const DEFAULT_SERVER_ERROR_MESSAGE =
  'Terjadi kesalahan saat mengirim struk. Coba lagi beberapa saat.';
const DEFAULT_DUPLICATE_MESSAGE =
  'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?';
const DEFAULT_MANUAL_FALLBACK_MESSAGE =
  'Nominal tidak terbaca. Isi sendiri, ya.';
const DEFAULT_VALIDATION_ERROR_MESSAGE =
  'Permintaan tidak dapat diproses karena data tidak valid.';
const DEFAULT_SESSION_EXPIRED_MESSAGE =
  'Sesi login berakhir. Silakan masuk kembali.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidMerchant(value: unknown): value is string | null {
  if (value === null) {
    return true;
  }
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= MAX_MERCHANT_LENGTH;
}

/**
 * Strictly validates an ExpenseRecord from 201 or 409 responses against docs/api.md rules.
 */
export function parseExpenseRecord(value: unknown): ExpenseRecord | null {
  if (!isRecord(value)) {
    return null;
  }

  const { id, nominal, merchant, tanggal, sumber, dibuat_pada } = value;
  const validSource = sumber === 'struk' || sumber === 'manual';
  const validAmount =
    typeof nominal === 'number' &&
    Number.isInteger(nominal) &&
    nominal >= MIN_EXPENSE_AMOUNT &&
    nominal <= MAX_EXPENSE_AMOUNT;

  if (
    !isNonEmptyString(id) ||
    !validAmount ||
    !isValidMerchant(merchant) ||
    typeof tanggal !== 'string' ||
    !isValidCalendarDate(tanggal) ||
    !validSource ||
    !isNonEmptyString(dibuat_pada)
  ) {
    return null;
  }

  return {
    id: id.trim(),
    nominal,
    merchant: merchant === null ? null : merchant.trim(),
    tanggal,
    sumber,
    dibuat_pada: dibuat_pada.trim(),
  };
}

function parseApiError(value: unknown): ParsedApiError | null {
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

type ReadBodyResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly aborted: boolean };

/**
 * Reads and parses the response body while honoring AbortSignal so stalled body reads
 * are terminated cleanly when the timeout or caller signal aborts.
 */
async function readResponseJsonWithAbort(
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

/**
 * Sends extracted receipt plain text to POST /v1/struk with timeout protection.
 * Never logs raw receipt text or auth tokens, and never transmits image URIs.
 */
export async function submitReceiptText({
  apiUrl,
  authToken,
  payload,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  signal: externalSignal,
}: SubmitReceiptOptions): Promise<SubmitReceiptResult> {
  if (externalSignal?.aborted) {
    return { kind: 'aborted' };
  }

  const baseUrl = apiUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/v1/struk`;

  const requestBody: SubmitReceiptPayload = {
    id_permintaan: payload.id_permintaan,
    teks: payload.teks,
    tanggal_hari_ini: payload.tanggal_hari_ini,
    simpan_walau_mirip: payload.simpan_walau_mirip,
  };

  const controller = new AbortController();
  let didTimeout = false;
  let didExternalAbort = false;

  const handleExternalAbort = () => {
    didExternalAbort = true;
    controller.abort();
  };

  if (externalSignal) {
    externalSignal.addEventListener('abort', handleExternalAbort, {
      once: true,
    });
  }

  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;

  const timeoutId = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, effectiveTimeoutMs);

  try {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
    } catch {
      if (didTimeout) {
        return {
          kind: 'timeout',
          message: DEFAULT_TIMEOUT_ERROR_MESSAGE,
        };
      }
      if (didExternalAbort || externalSignal?.aborted) {
        return { kind: 'aborted' };
      }
      return {
        kind: 'network_error',
        message: DEFAULT_NETWORK_ERROR_MESSAGE,
      };
    }

    const bodyResult = await readResponseJsonWithAbort(
      response,
      controller.signal
    );
    if (!bodyResult.ok && bodyResult.aborted) {
      if (didTimeout) {
        return {
          kind: 'timeout',
          message: DEFAULT_TIMEOUT_ERROR_MESSAGE,
        };
      }
      return { kind: 'aborted' };
    }

    const body = bodyResult.ok ? bodyResult.value : null;

    if (response.status === 201) {
      const expense = parseExpenseRecord(body);
      if (expense) {
        return {
          kind: 'saved',
          expense,
        };
      }

      return {
        kind: 'server_error',
        status: response.status,
        message: DEFAULT_SERVER_ERROR_MESSAGE,
        retryable: true,
      };
    }

    const apiError = parseApiError(body);
    const trustedMessage =
      apiError && apiError.isKnownCode && apiError.message.length > 0
        ? apiError.message
        : null;

    if (response.status === 401) {
      return {
        kind: 'session_expired',
        message: trustedMessage ?? DEFAULT_SESSION_EXPIRED_MESSAGE,
      };
    }

    if (response.status === 409 && apiError?.code === 'mungkin_dobel') {
      const existingExpense = isRecord(body)
        ? parseExpenseRecord(body.pengeluaran)
        : null;
      if (existingExpense) {
        return {
          kind: 'duplicate',
          message: trustedMessage ?? DEFAULT_DUPLICATE_MESSAGE,
          expense: existingExpense,
        };
      }

      return {
        kind: 'server_error',
        status: response.status,
        message: DEFAULT_SERVER_ERROR_MESSAGE,
        retryable: true,
      };
    }

    if (response.status === 422 && apiError && apiError.isKnownCode) {
      if (apiError.code === 'nominal_tidak_terbaca') {
        return {
          kind: 'manual_fallback',
          code: 'nominal_tidak_terbaca',
          message: trustedMessage ?? DEFAULT_MANUAL_FALLBACK_MESSAGE,
        };
      }

      if (apiError.code === 'isian_tidak_valid') {
        if (apiError.fieldErrors?.teks) {
          return {
            kind: 'manual_fallback',
            code: 'isian_tidak_valid',
            message: apiError.fieldErrors.teks,
          };
        }

        const firstFieldMessage = apiError.fieldErrors
          ? Object.values(apiError.fieldErrors)[0]
          : undefined;
        return {
          kind: 'validation_error',
          status: 422,
          code: 'isian_tidak_valid',
          message:
            firstFieldMessage ??
            trustedMessage ??
            DEFAULT_VALIDATION_ERROR_MESSAGE,
          retryable: false,
        };
      }
    }

    const isRetryableStatus = response.status >= 500 || response.status === 408;

    if (apiError && !apiError.isKnownCode) {
      return {
        kind: 'server_error',
        status: response.status,
        message: DEFAULT_SERVER_ERROR_MESSAGE,
        retryable: isRetryableStatus,
      };
    }

    return {
      kind: 'server_error',
      status: response.status,
      ...(apiError ? { code: apiError.code } : {}),
      message: trustedMessage ?? DEFAULT_SERVER_ERROR_MESSAGE,
      retryable: isRetryableStatus,
    };
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', handleExternalAbort);
    }
  }
}
