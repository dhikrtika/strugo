import { isValidCalendarDate } from '../utils/date';
import {
  createRequestAbortScope,
  DEFAULT_REQUEST_TIMEOUT_MS,
  getTrustedApiErrorMessage,
  isNonEmptyString,
  isRecord,
  KNOWN_API_ERROR_CODES,
  parseApiError,
  readResponseJsonWithAbort,
  type FetchLike,
} from './apiErrors';

export { DEFAULT_REQUEST_TIMEOUT_MS, KNOWN_API_ERROR_CODES, type FetchLike };
export const MIN_EXPENSE_AMOUNT = 1;
export const MAX_EXPENSE_AMOUNT = 1_000_000_000;
export const MAX_MERCHANT_LENGTH = 100;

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

  const abortScope = createRequestAbortScope(timeoutMs, externalSignal);

  try {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(requestBody),
        signal: abortScope.signal,
      });
    } catch {
      if (abortScope.didTimeout()) {
        return {
          kind: 'timeout',
          message: DEFAULT_TIMEOUT_ERROR_MESSAGE,
        };
      }
      if (abortScope.didExternalAbort()) {
        return { kind: 'aborted' };
      }
      return {
        kind: 'network_error',
        message: DEFAULT_NETWORK_ERROR_MESSAGE,
      };
    }

    if (response.redirected === true) {
      return {
        kind: 'server_error',
        status: response.status,
        message: DEFAULT_NON_RETRYABLE_ERROR_MESSAGE,
        retryable: false,
      };
    }

    const bodyResult = await readResponseJsonWithAbort(
      response,
      abortScope.signal
    );
    if (!bodyResult.ok && bodyResult.aborted) {
      if (abortScope.didTimeout()) {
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
    const trustedMessage = getTrustedApiErrorMessage(apiError);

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
    abortScope.cleanup();
  }
}
