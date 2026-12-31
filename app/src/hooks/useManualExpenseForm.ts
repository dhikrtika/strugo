import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import {
  createManualExpense,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_MERCHANT_LENGTH,
  type CreateManualExpensePayload,
  type ManualExpenseRecord,
} from '../services/expenseApi';
import { type PendingManualExpenseStorage } from '../services/pendingManualExpenseStorage';
import {
  formatAmountInput,
  parseAmountInput,
  type FormatAmountInputOptions,
} from '../utils/amountInput';
import {
  formatLocalDate,
  isValidCalendarDate,
  shiftCalendarDate,
} from '../utils/date';
import { createRequestId as defaultCreateRequestId } from '../utils/uuid';

export interface ManualExpenseFormFieldErrors {
  readonly amount?: string;
  readonly merchant?: string;
  readonly spent_on?: string;
}

export type ManualExpenseSubmissionStatus =
  | 'idle'
  | 'submitting'
  | 'uncertain_retry';

export interface UseManualExpenseFormOptions {
  readonly apiUrl: string | null;
  readonly authToken: string | null;
  readonly accountKey?: string | null;
  readonly initialPendingSubmission?: CreateManualExpensePayload | null;
  readonly pendingExpenseStorage?: PendingManualExpenseStorage;
  readonly createExpense?: typeof createManualExpense;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly onSaved?: (expense: ManualExpenseRecord) => void;
  readonly onSessionExpired?: (message: string, rejectedToken: string) => void;
  readonly onPendingSubmissionChange?: (
    pending: CreateManualExpensePayload | null
  ) => void;
}

export interface ManualExpenseFormController {
  readonly amountText: string;
  readonly merchant: string;
  readonly spentOn: string;
  readonly todayDate: string;
  readonly yesterdayDate: string;
  readonly fieldErrors: ManualExpenseFormFieldErrors;
  readonly formError: string | null;
  readonly submissionStatus: ManualExpenseSubmissionStatus;
  readonly isSubmitting: boolean;
  readonly isFormLocked: boolean;
  readonly hasUnsavedChanges: boolean;
  readonly setAmountText: (
    raw: string,
    options?: FormatAmountInputOptions
  ) => void;
  readonly setMerchant: (value: string) => void;
  readonly setSpentOn: (value: string) => void;
  readonly selectToday: () => void;
  readonly selectYesterday: () => void;
  readonly submit: () => Promise<void>;
  readonly reset: () => void;
}

const DEFAULT_CONFIG_ERROR_MESSAGE =
  'Alamat server belum diatur. Lengkapi EXPO_PUBLIC_API_URL terlebih dahulu.';
const DEFAULT_AUTH_REQUIRED_MESSAGE =
  'Sesi login tidak ditemukan. Silakan masuk kembali.';
const PERSIST_PENDING_ERROR_MESSAGE =
  'Gagal menyimpan cadangan di HP sebelum mengirim. Coba simpan lagi.';
const RESUMED_PENDING_MESSAGE =
  'Catatan ini belum pasti tersimpan ke server. Coba simpan lagi untuk memastikan.';
const MIDNIGHT_ROLLOVER_BUFFER_MS = 50;
const MIN_ROLLOVER_DELAY_MS = 50;
const MAX_ROLLOVER_DELAY_MS = 86_400_000 + MIDNIGHT_ROLLOVER_BUFFER_MS;

function getMsUntilNextLocalMidnight(): number {
  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    MIDNIGHT_ROLLOVER_BUFFER_MS
  );
  const delta = nextMidnight.getTime() - now.getTime();
  return Math.min(Math.max(delta, MIN_ROLLOVER_DELAY_MS), MAX_ROLLOVER_DELAY_MS);
}

export function useManualExpenseForm({
  apiUrl,
  authToken,
  accountKey = null,
  initialPendingSubmission = null,
  pendingExpenseStorage,
  createExpense = createManualExpense,
  createRequestId = defaultCreateRequestId,
  getTodayLocalDate = formatLocalDate,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  onSaved,
  onSessionExpired,
  onPendingSubmissionChange,
}: UseManualExpenseFormOptions): ManualExpenseFormController {
  const [todayDate, setTodayDate] = useState<string>(() => getTodayLocalDate());
  const [amountText, setAmountTextState] = useState<string>(() =>
    initialPendingSubmission
      ? formatAmountInput(String(initialPendingSubmission.amount))
      : ''
  );
  const [merchant, setMerchantState] = useState<string>(
    () => initialPendingSubmission?.merchant ?? ''
  );
  const [spentOn, setSpentOnState] = useState<string>(
    () => initialPendingSubmission?.spent_on ?? todayDate
  );
  const [fieldErrors, setFieldErrors] = useState<ManualExpenseFormFieldErrors>(
    {}
  );
  const [formError, setFormError] = useState<string | null>(() =>
    initialPendingSubmission ? RESUMED_PENDING_MESSAGE : null
  );
  const [submissionStatus, setSubmissionStatus] =
    useState<ManualExpenseSubmissionStatus>(() =>
      initialPendingSubmission ? 'uncertain_retry' : 'idle'
    );

  const todayDateRef = useRef(todayDate);
  const amountTextRef = useRef(amountText);
  const merchantRef = useRef(merchant);
  const spentOnRef = useRef(spentOn);
  const isDateEditedRef = useRef(Boolean(initialPendingSubmission));

  const isSubmittingRef = useRef(false);
  const formGenerationRef = useRef(0);
  const frozenSubmissionRef = useRef<CreateManualExpensePayload | null>(
    initialPendingSubmission
  );
  const abortControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const normalizedAuthToken = authToken?.trim() || null;
  const previousAuthTokenRef = useRef<string | null>(normalizedAuthToken);
  const getTodayLocalDateRef = useRef(getTodayLocalDate);

  useEffect(() => {
    getTodayLocalDateRef.current = getTodayLocalDate;
  }, [getTodayLocalDate]);

  const abortInFlight = useCallback(() => {
    const controller = abortControllerRef.current;
    if (controller) {
      abortControllerRef.current = null;
      controller.abort();
    }
  }, []);

  const refreshTodayDate = useCallback(() => {
    const freshToday = getTodayLocalDateRef.current();
    const todayChanged = freshToday !== todayDateRef.current;

    if (todayChanged) {
      todayDateRef.current = freshToday;
      if (mountedRef.current) {
        setTodayDate(freshToday);
      }
    }

    if (
      mountedRef.current &&
      !isDateEditedRef.current &&
      !isSubmittingRef.current &&
      frozenSubmissionRef.current === null &&
      spentOnRef.current !== freshToday
    ) {
      spentOnRef.current = freshToday;
      setSpentOnState(freshToday);
    }

    return freshToday;
  }, []);

  const unlockFormToIdle = useCallback(() => {
    isSubmittingRef.current = false;
    refreshTodayDate();
    if (mountedRef.current) {
      setSubmissionStatus('idle');
    }
  }, [refreshTodayDate]);

  const resetFormState = useCallback(() => {
    formGenerationRef.current += 1;
    isSubmittingRef.current = false;
    frozenSubmissionRef.current = null;
    abortInFlight();

    const freshToday = getTodayLocalDateRef.current();
    todayDateRef.current = freshToday;
    amountTextRef.current = '';
    merchantRef.current = '';
    spentOnRef.current = freshToday;
    isDateEditedRef.current = false;

    if (mountedRef.current) {
      setTodayDate(freshToday);
      setAmountTextState('');
      setMerchantState('');
      setSpentOnState(freshToday);
      setFieldErrors({});
      setFormError(null);
      setSubmissionStatus('idle');
    }
  }, [abortInFlight]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      formGenerationRef.current += 1;
      isSubmittingRef.current = false;
      abortInFlight();
    };
  }, [abortInFlight]);

  // Keep "Hari ini" fresh when the app resumes or stays open past local midnight.
  useEffect(() => {
    let rolloverTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleMidnightRefresh = () => {
      if (rolloverTimer !== null) {
        clearTimeout(rolloverTimer);
      }
      rolloverTimer = setTimeout(() => {
        if (!mountedRef.current) {
          return;
        }
        refreshTodayDate();
        scheduleMidnightRefresh();
      }, getMsUntilNextLocalMidnight());
    };

    scheduleMidnightRefresh();

    const subscription = AppState.addEventListener(
      'change',
      (nextAppState: AppStateStatus) => {
        if (nextAppState === 'active') {
          refreshTodayDate();
          scheduleMidnightRefresh();
        }
      }
    );

    return () => {
      if (rolloverTimer !== null) {
        clearTimeout(rolloverTimer);
      }
      subscription.remove();
    };
  }, [refreshTodayDate]);

  // Abort in-flight requests and wipe form state + pending storage whenever the
  // authenticated session changes (sign-out or account switch) to prevent leaks.
  useEffect(() => {
    if (previousAuthTokenRef.current === normalizedAuthToken) {
      return;
    }

    previousAuthTokenRef.current = normalizedAuthToken;
    if (pendingExpenseStorage) {
      void Promise.resolve()
        .then(() => pendingExpenseStorage.clear())
        .catch(() => false);
    }
    onPendingSubmissionChange?.(null);
    resetFormState();
  }, [
    normalizedAuthToken,
    onPendingSubmissionChange,
    pendingExpenseStorage,
    resetFormState,
  ]);

  const setAmountText = useCallback(
    (raw: string, options?: FormatAmountInputOptions) => {
      if (isSubmittingRef.current || frozenSubmissionRef.current !== null) {
        return;
      }
      const formatted = formatAmountInput(raw, amountTextRef.current, options);
      amountTextRef.current = formatted;
      setAmountTextState(formatted);
      setFieldErrors((prev) =>
        prev.amount ? { ...prev, amount: undefined } : prev
      );
      setFormError(null);
    },
    []
  );

  const setMerchant = useCallback((value: string) => {
    if (isSubmittingRef.current || frozenSubmissionRef.current !== null) {
      return;
    }
    merchantRef.current = value;
    setMerchantState(value);
    setFieldErrors((prev) =>
      prev.merchant ? { ...prev, merchant: undefined } : prev
    );
    setFormError(null);
  }, []);

  const setSpentOn = useCallback((value: string) => {
    if (isSubmittingRef.current || frozenSubmissionRef.current !== null) {
      return;
    }
    // Preserve any manually entered date across midnight rollover, even if it matches today.
    isDateEditedRef.current = true;
    spentOnRef.current = value;
    setSpentOnState(value);
    setFieldErrors((prev) =>
      prev.spent_on ? { ...prev, spent_on: undefined } : prev
    );
    setFormError(null);
  }, []);

  const selectToday = useCallback(() => {
    if (isSubmittingRef.current || frozenSubmissionRef.current !== null) {
      return;
    }
    const freshToday = refreshTodayDate();
    isDateEditedRef.current = false;
    spentOnRef.current = freshToday;
    setSpentOnState(freshToday);
    setFieldErrors((prev) =>
      prev.spent_on ? { ...prev, spent_on: undefined } : prev
    );
    setFormError(null);
  }, [refreshTodayDate]);

  const selectYesterday = useCallback(() => {
    if (isSubmittingRef.current || frozenSubmissionRef.current !== null) {
      return;
    }
    isDateEditedRef.current = true;
    const freshToday = refreshTodayDate();
    const freshYesterday = shiftCalendarDate(freshToday, -1);
    spentOnRef.current = freshYesterday;
    setSpentOnState(freshYesterday);
    setFieldErrors((prev) =>
      prev.spent_on ? { ...prev, spent_on: undefined } : prev
    );
    setFormError(null);
  }, [refreshTodayDate]);

  const clearPersistedPending = useCallback(async (): Promise<boolean> => {
    frozenSubmissionRef.current = null;
    onPendingSubmissionChange?.(null);
    if (!pendingExpenseStorage) {
      return true;
    }

    try {
      const cleared = await pendingExpenseStorage.clear();
      return cleared !== false;
    } catch {
      return false;
    }
  }, [onPendingSubmissionChange, pendingExpenseStorage]);

  const submit = useCallback(async () => {
    // Synchronous double-tap guard before any validation or await.
    if (isSubmittingRef.current) {
      return;
    }

    const normalizedApiUrl = apiUrl?.trim() ?? '';
    if (!normalizedApiUrl) {
      setFieldErrors({});
      setFormError(DEFAULT_CONFIG_ERROR_MESSAGE);
      return;
    }

    if (!normalizedAuthToken) {
      setFieldErrors({});
      setFormError(DEFAULT_AUTH_REQUIRED_MESSAGE);
      return;
    }

    const isRetryOfFrozen = frozenSubmissionRef.current !== null;
    let payloadToSend: CreateManualExpensePayload;

    if (frozenSubmissionRef.current !== null) {
      // Retry MUST resend the exact frozen snapshot and exact same request_id.
      payloadToSend = frozenSubmissionRef.current;
    } else {
      const nextFieldErrors: {
        amount?: string;
        merchant?: string;
        spent_on?: string;
      } = {};

      const parsedAmount = parseAmountInput(amountTextRef.current);
      if (!parsedAmount.ok) {
        nextFieldErrors.amount = parsedAmount.error;
      }

      const trimmedMerchant = merchantRef.current.trim();
      const merchantCodePointCount = Array.from(trimmedMerchant).length;
      if (merchantCodePointCount === 0) {
        nextFieldErrors.merchant = 'Nama toko wajib diisi.';
      } else if (merchantCodePointCount > MAX_MERCHANT_LENGTH) {
        nextFieldErrors.merchant = 'Nama toko maksimal 100 karakter.';
      }

      const trimmedDate = spentOnRef.current.trim();
      if (trimmedDate.length === 0) {
        nextFieldErrors.spent_on = 'Tanggal wajib diisi.';
      } else if (!isValidCalendarDate(trimmedDate)) {
        nextFieldErrors.spent_on =
          'Tanggal tidak valid. Gunakan format YYYY-MM-DD.';
      }

      if (
        nextFieldErrors.amount ||
        nextFieldErrors.merchant ||
        nextFieldErrors.spent_on
      ) {
        setFieldErrors(nextFieldErrors);
        setFormError(null);
        return;
      }

      payloadToSend = {
        request_id: createRequestId(),
        amount: parsedAmount.ok ? parsedAmount.amount : 0,
        merchant: trimmedMerchant,
        spent_on: trimmedDate,
      };
    }

    // Lock synchronously before starting storage persistence or network I/O.
    isSubmittingRef.current = true;
    const generation = formGenerationRef.current;
    const submittedToken = normalizedAuthToken;

    setFieldErrors({});
    setFormError(null);
    setSubmissionStatus('submitting');

    // Persist pending payload to secure storage BEFORE firing POST /v1/expenses.
    if (!isRetryOfFrozen && pendingExpenseStorage && accountKey) {
      try {
        await pendingExpenseStorage.save(accountKey, payloadToSend);
      } catch {
        if (mountedRef.current && generation === formGenerationRef.current) {
          setFormError(PERSIST_PENDING_ERROR_MESSAGE);
          unlockFormToIdle();
        }
        return;
      }

      if (!mountedRef.current || generation !== formGenerationRef.current) {
        return;
      }
    }

    frozenSubmissionRef.current = payloadToSend;
    onPendingSubmissionChange?.(payloadToSend);

    abortInFlight();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await createExpense({
        apiUrl: normalizedApiUrl,
        authToken: submittedToken,
        payload: payloadToSend,
        timeoutMs: requestTimeoutMs,
        signal: controller.signal,
      });

      if (!mountedRef.current || generation !== formGenerationRef.current) {
        return;
      }

      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }

      switch (result.kind) {
        case 'aborted':
          if (frozenSubmissionRef.current !== null) {
            setSubmissionStatus('uncertain_retry');
          } else {
            unlockFormToIdle();
          }
          return;

        case 'saved':
          await clearPersistedPending();
          if (!mountedRef.current || generation !== formGenerationRef.current) {
            return;
          }
          resetFormState();
          onSaved?.(result.expense);
          return;

        case 'validation_error': {
          // Server definitively rejected without saving -> clear pending storage,
          // unlock editing, and mint a fresh request_id on the next submit.
          await clearPersistedPending();
          if (!mountedRef.current || generation !== formGenerationRef.current) {
            return;
          }
          const mappedFieldErrors: ManualExpenseFormFieldErrors = {
            ...(result.fieldErrors.amount
              ? { amount: result.fieldErrors.amount }
              : {}),
            ...(result.fieldErrors.merchant
              ? { merchant: result.fieldErrors.merchant }
              : {}),
            ...(result.fieldErrors.spent_on
              ? { spent_on: result.fieldErrors.spent_on }
              : {}),
          };
          const hasVisibleFieldError = Boolean(
            mappedFieldErrors.amount ||
              mappedFieldErrors.merchant ||
              mappedFieldErrors.spent_on
          );

          setFieldErrors(mappedFieldErrors);
          setFormError(
            result.fieldErrors.request_id ??
              (hasVisibleFieldError ? null : result.message)
          );
          unlockFormToIdle();
          return;
        }

        case 'session_expired':
          await clearPersistedPending();
          if (!mountedRef.current || generation !== formGenerationRef.current) {
            return;
          }
          setFormError(result.message);
          unlockFormToIdle();
          onSessionExpired?.(result.message, submittedToken);
          return;

        case 'timeout':
        case 'network_error':
          // Uncertain outcome -> keep payload and request_id frozen & persisted.
          setFormError(result.message);
          setSubmissionStatus('uncertain_retry');
          return;

        case 'server_error':
          if (result.retryable) {
            setFormError(result.message);
            setSubmissionStatus('uncertain_retry');
          } else {
            // Definitive non-retryable 4xx/redirect -> unlock editing & clear storage.
            await clearPersistedPending();
            if (
              !mountedRef.current ||
              generation !== formGenerationRef.current
            ) {
              return;
            }
            setFormError(result.message);
            unlockFormToIdle();
          }
          return;
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (generation === formGenerationRef.current) {
        isSubmittingRef.current = false;
      }
    }
  }, [
    abortInFlight,
    accountKey,
    apiUrl,
    clearPersistedPending,
    createExpense,
    createRequestId,
    normalizedAuthToken,
    onPendingSubmissionChange,
    onSaved,
    onSessionExpired,
    pendingExpenseStorage,
    requestTimeoutMs,
    resetFormState,
    unlockFormToIdle,
  ]);

  const yesterdayDate = shiftCalendarDate(todayDate, -1);
  const isSubmitting = submissionStatus === 'submitting';
  const isFormLocked = submissionStatus !== 'idle';
  const hasUnsavedChanges =
    amountText.trim().length > 0 ||
    merchant.trim().length > 0 ||
    spentOn.trim() !== todayDate;

  return {
    amountText,
    merchant,
    spentOn,
    todayDate,
    yesterdayDate,
    fieldErrors,
    formError,
    submissionStatus,
    isSubmitting,
    isFormLocked,
    hasUnsavedChanges,
    setAmountText,
    setMerchant,
    setSpentOn,
    selectToday,
    selectYesterday,
    submit,
    reset: resetFormState,
  };
}
