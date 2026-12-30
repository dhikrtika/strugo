import { isValidStrictUtcIsoTimestamp } from '../utils/date';
import { isUuid } from '../utils/uuid';
import {
  createRequestAbortScope,
  DEFAULT_REQUEST_TIMEOUT_MS,
  getTrustedApiErrorMessage,
  KNOWN_API_ERROR_CODES,
  parseApiError,
  readResponseJsonWithAbort,
  type FetchLike,
} from './apiErrors';
import {
  MAX_EXPENSE_AMOUNT,
  MAX_MERCHANT_LENGTH,
  MIN_EXPENSE_AMOUNT,
  parseExpenseRecord,
  type ExpenseRecord,
} from './strukApi';

export {
  DEFAULT_REQUEST_TIMEOUT_MS,
  KNOWN_API_ERROR_CODES,
  MAX_EXPENSE_AMOUNT,
  MAX_MERCHANT_LENGTH,
  MIN_EXPENSE_AMOUNT,
  type FetchLike,
};

/**
 * Expense record wire contract returned by POST /v1/expenses (201 Created).
 * For manual expenses, merchant is always a non-null trimmed string and source is "manual".
 */
export interface ManualExpenseRecord extends ExpenseRecord {
  readonly merchant: string;
  readonly source: 'manual';
}

/**
 * Request body wire contract for POST /v1/expenses.
 * Property names match docs/api.md JSON schema verbatim.
 */
export interface CreateManualExpensePayload {
  readonly request_id: string;
  readonly amount: number;
  readonly merchant: string;
  readonly spent_on: string;
}

export type ManualExpenseField =
  | 'amount'
  | 'merchant'
  | 'spent_on'
  | 'request_id';

export type ManualExpenseFieldErrors = Partial<
  Readonly<Record<ManualExpenseField, string>>
>;

export type CreateManualExpenseResult =
  | {
      readonly kind: 'saved';
      readonly expense: ManualExpenseRecord;
    }
  | {
      readonly kind: 'validation_error';
      readonly status: 422;
      readonly code: 'validation_error';
      readonly message: string;
      readonly fieldErrors: ManualExpenseFieldErrors;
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

export interface CreateManualExpenseOptions {
  readonly apiUrl: string;
  readonly authToken: string;
  readonly payload: CreateManualExpensePayload;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

const RECOGNIZED_FIELDS: readonly ManualExpenseField[] = [
  'amount',
  'merchant',
  'spent_on',
  'request_id',
];

const DEFAULT_NETWORK_ERROR_MESSAGE =
  'Koneksi terputus saat menyimpan. Pengeluaran mungkin sudah tersimpan atau belum. Coba simpan lagi untuk memastikan.';
const DEFAULT_TIMEOUT_ERROR_MESSAGE =
  'Waktu tunggu server habis. Pengeluaran mungkin sudah tersimpan atau belum. Coba simpan lagi untuk memastikan.';
const DEFAULT_UNREADABLE_SAVED_MESSAGE =
  'Balasan server tidak dapat dibaca. Pengeluaran mungkin sudah tersimpan. Coba simpan lagi untuk memastikan.';
const DEFAULT_SERVER_ERROR_MESSAGE =
  'Terjadi gangguan pada server. Pengeluaran mungkin sudah tersimpan atau belum. Coba simpan lagi untuk memastikan.';
const DEFAULT_NON_RETRYABLE_ERROR_MESSAGE =
  'Permintaan tidak dapat diproses. Periksa kembali isian atau coba lagi.';
const DEFAULT_VALIDATION_ERROR_MESSAGE = 'Ada isian yang perlu diperbaiki.';
const DEFAULT_SESSION_EXPIRED_MESSAGE =
  'Sesi login berakhir. Silakan masuk kembali.';

/**
 * Strictly validates a 201 Created response from POST /v1/expenses.
 * Shares ExpenseRecord validation with strukApi and additionally requires:
 * - canonical UUID `id`
 * - non-null `merchant`
 * - `source === 'manual'`
 * - strict ISO-8601 `created_at` timestamp with explicit timezone
 */
export function parseManualExpenseRecord(
  value: unknown
): ManualExpenseRecord | null {
  const parsed = parseExpenseRecord(value);
  if (
    !parsed ||
    parsed.merchant === null ||
    parsed.source !== 'manual' ||
    !isUuid(parsed.id) ||
    !isValidStrictUtcIsoTimestamp(parsed.created_at)
  ) {
    return null;
  }

  return {
    ...parsed,
    merchant: parsed.merchant,
    source: 'manual',
  };
}

function extractManualFieldErrors(
  rawFields: Readonly<Record<string, string>> | undefined
): ManualExpenseFieldErrors {
  if (!rawFields) {
    return {};
  }

  const mapped: Partial<Record<ManualExpenseField, string>> = {};
  for (const field of RECOGNIZED_FIELDS) {
    const message = rawFields[field];
    if (typeof message === 'string' && message.trim().length > 0) {
      mapped[field] = message.trim();
    }
  }

  return mapped;
}

/**
 * Creates a manual expense via POST /v1/expenses with timeout and abort guards.
 * Never logs auth tokens or payloads.
 */
export async function createManualExpense({
  apiUrl,
  authToken,
  payload,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  signal: externalSignal,
}: CreateManualExpenseOptions): Promise<CreateManualExpenseResult> {
  if (externalSignal?.aborted) {
    return { kind: 'aborted' };
  }

  const baseUrl = apiUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/v1/expenses`;

  const requestBody: CreateManualExpensePayload = {
    request_id: payload.request_id,
    amount: payload.amount,
    merchant: payload.merchant,
    spent_on: payload.spent_on,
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
      const expense = parseManualExpenseRecord(body);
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

    if (
      response.status === 422 &&
      apiError?.isKnownCode &&
      apiError.code === 'validation_error'
    ) {
      return {
        kind: 'validation_error',
        status: 422,
        code: 'validation_error',
        message: trustedMessage ?? DEFAULT_VALIDATION_ERROR_MESSAGE,
        fieldErrors: extractManualFieldErrors(apiError.fieldErrors),
      };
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
