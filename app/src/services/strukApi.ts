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
  'google_login_failed',
  'invalid_session',
  'not_found',
  'method_not_allowed',
  'possible_duplicate',
  'amount_not_found',
  'validation_error',
  'server_error',
]);

export type ExpenseSource = 'receipt' | 'manual';

/**
 * Expense record wire contract returned by POST /v1/receipts (201 & 409).
 * Property names match docs/api.md JSON schema verbatim.
 */
export interface ExpenseRecord {
  readonly id: string;
  readonly amount: number;
  readonly merchant: string | null;
  readonly spent_on: string;
  readonly source: ExpenseSource;
  readonly created_at: string;
}

/**
 * Request body wire contract for POST /v1/receipts.
 * Property names match docs/api.md JSON schema verbatim.
 */
export interface SubmitReceiptPayload {
  readonly request_id: string;
  readonly text: string;
  readonly today: string;
  readonly allow_duplicate: boolean;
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
      readonly code: 'amount_not_found' | 'validation_error';
      readonly message: string;
    }
  | {
      readonly kind: 'validation_error';
      readonly status: 422;
      readonly code: 'validation_error';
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
  'Koneksi terputus saat mengirim struk. Pengeluaran mungkin sudah tersimpan atau belum. Coba lagi untuk memastikan.';
const DEFAULT_TIMEOUT_ERROR_MESSAGE =
  'Waktu tunggu server habis. Pengeluaran mungkin sudah tersimpan atau belum. Coba lagi untuk memastikan.';
const DEFAULT_UNREADABLE_SAVED_MESSAGE =
  'Balasan server tidak dapat dibaca. Pengeluaran mungkin sudah tersimpan. Coba lagi untuk memastikan.';
const DEFAULT_SERVER_ERROR_MESSAGE =
  'Terjadi gangguan pada server. Pengeluaran mungkin sudah tersimpan atau belum. Coba lagi untuk memastikan.';
const DEFAULT_NON_RETRYABLE_ERROR_MESSAGE =
  'Permintaan tidak dapat diproses. Coba bagikan ulang struk atau isi manual.';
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
  const codePointCount = Array.from(trimmed).length;
  return codePointCount >= 1 && codePointCount <= MAX_MERCHANT_LENGTH;
}

/**
 * Strictly validates an ExpenseRecord from 201 or 409 responses against docs/api.md rules.
 */
export function parseExpenseRecord(value: unknown): ExpenseRecord | null {
  if (!isRecord(value)) {
    return null;
  }

  const { id, amount, merchant, spent_on, source, created_at } = value;
  const validSource = source === 'receipt' || source === 'manual';
  const validAmount =
    typeof amount === 'number' &&
    Number.isInteger(amount) &&
    amount >= MIN_EXPENSE_AMOUNT &&
    amount <= MAX_EXPENSE_AMOUNT;

  if (
    !isNonEmptyString(id) ||
    !validAmount ||
    !isValidMerchant(merchant) ||
    typeof spent_on !== 'string' ||
    !isValidCalendarDate(spent_on) ||
    !validSource ||
    !isNonEmptyString(created_at)
  ) {
    return null;
  }

  return {
    id: id.trim(),
    amount,
    merchant: merchant === null ? null : merchant.trim(),
    spent_on,
    source,
    created_at: created_at.trim(),
  };
}

function parseApiError(value: unknown): ParsedApiError | null {
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }

  const { code, message, fields } = value.error;
  if (!isNonEmptyString(code) || typeof message !== 'string') {
    return null;
  }

  const normalizedCode = code.trim();
  const isKnownCode = KNOWN_API_ERROR_CODES.has(normalizedCode);

  let fieldErrors: Record<string, string> | undefined;
  if (isRecord(fields)) {
    fieldErrors = {};
    for (const [key, fieldMessage] of Object.entries(fields)) {
      if (typeof fieldMessage === 'string' && fieldMessage.trim().length > 0) {
        fieldErrors[key] = fieldMessage.trim();
      }
    }
  }

  return {
    code: normalizedCode,
    message: message.trim(),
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
 * Sends extracted receipt plain text to POST /v1/receipts with timeout protection.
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
  const endpoint = `${baseUrl}/v1/receipts`;

  const requestBody: SubmitReceiptPayload = {
    request_id: payload.request_id,
    text: payload.text,
    today: payload.today,
    allow_duplicate: payload.allow_duplicate,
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
        message: DEFAULT_UNREADABLE_SAVED_MESSAGE,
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

    if (response.status === 409 && apiError?.code === 'possible_duplicate') {
      const existingExpense = isRecord(body)
        ? parseExpenseRecord(body.expense)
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
      if (apiError.code === 'amount_not_found') {
        return {
          kind: 'manual_fallback',
          code: 'amount_not_found',
          message: trustedMessage ?? DEFAULT_MANUAL_FALLBACK_MESSAGE,
        };
      }

      if (apiError.code === 'validation_error') {
        if (apiError.fieldErrors?.text) {
          return {
            kind: 'manual_fallback',
            code: 'validation_error',
            message: apiError.fieldErrors.text,
          };
        }

        const firstFieldMessage = apiError.fieldErrors
          ? Object.values(apiError.fieldErrors)[0]
          : undefined;
        return {
          kind: 'validation_error',
          status: 422,
          code: 'validation_error',
          message:
            firstFieldMessage ??
            trustedMessage ??
            DEFAULT_VALIDATION_ERROR_MESSAGE,
          retryable: false,
        };
      }
    }

    const isRetryableStatus = response.status >= 500 || response.status === 408;
    const defaultStatusMessage = isRetryableStatus
      ? DEFAULT_SERVER_ERROR_MESSAGE
      : DEFAULT_NON_RETRYABLE_ERROR_MESSAGE;

    if (apiError && !apiError.isKnownCode) {
      return {
        kind: 'server_error',
        status: response.status,
        message: defaultStatusMessage,
        retryable: isRetryableStatus,
      };
    }

    return {
      kind: 'server_error',
      status: response.status,
      ...(apiError ? { code: apiError.code } : {}),
      message: trustedMessage ?? defaultStatusMessage,
      retryable: isRetryableStatus,
    };
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', handleExternalAbort);
    }
  }
}
