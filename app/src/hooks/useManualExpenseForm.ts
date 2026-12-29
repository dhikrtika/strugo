import { useCallback, useEffect, useRef, useState } from 'react';

import {
  createManualExpense,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_MERCHANT_LENGTH,
  type CreateManualExpensePayload,
  type ManualExpenseRecord,
} from '../services/expenseApi';
import { formatAmountInput, parseAmountInput } from '../utils/amountInput';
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

export interface UseManualExpenseFormOptions {
  readonly apiUrl: string | null;
  readonly authToken: string | null;
  readonly createExpense?: typeof createManualExpense;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly onSaved?: (expense: ManualExpenseRecord) => void;
  readonly onSessionExpired?: (message: string, rejectedToken: string) => void;
}

export interface ManualExpenseFormController {
  readonly amountText: string;
  readonly merchant: string;
  readonly spentOn: string;
  readonly todayDate: string;
  readonly yesterdayDate: string;
  readonly fieldErrors: ManualExpenseFormFieldErrors;
  readonly formError: string | null;
  readonly isSubmitting: boolean;
  readonly setAmountText: (raw: string) => void;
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

export function useManualExpenseForm({
  apiUrl,
  authToken,
  createExpense = createManualExpense,
  createRequestId = defaultCreateRequestId,
  getTodayLocalDate = formatLocalDate,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  onSaved,
  onSessionExpired,
}: UseManualExpenseFormOptions): ManualExpenseFormController {
  const initialToday = getTodayLocalDate();

  const [amountText, setAmountTextState] = useState('');
  const [merchant, setMerchantState] = useState('');
  const [spentOn, setSpentOnState] = useState(initialToday);
  const [fieldErrors, setFieldErrors] = useState<ManualExpenseFormFieldErrors>(
    {}
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const amountTextRef = useRef(amountText);
  const merchantRef = useRef(merchant);
  const spentOnRef = useRef(spentOn);

  const isSubmittingRef = useRef(false);
  const formGenerationRef = useRef(0);
  const pendingRequestIdRef = useRef<string | null>(null);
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

  const resetFormState = useCallback(() => {
    formGenerationRef.current += 1;
    isSubmittingRef.current = false;
    pendingRequestIdRef.current = null;
    abortInFlight();

    const freshToday = getTodayLocalDateRef.current();
    amountTextRef.current = '';
    merchantRef.current = '';
    spentOnRef.current = freshToday;

    if (mountedRef.current) {
      setAmountTextState('');
      setMerchantState('');
      setSpentOnState(freshToday);
      setFieldErrors({});
      setFormError(null);
      setIsSubmitting(false);
    }
  }, [abortInFlight]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      formGenerationRef.current += 1;
      isSubmittingRef.current = false;
      pendingRequestIdRef.current = null;
      abortInFlight();
    };
  }, [abortInFlight]);

  // Abort in-flight requests and wipe form state whenever the authenticated
  // session changes (sign-out or account switch) to prevent cross-account leaks.
  useEffect(() => {
    if (previousAuthTokenRef.current === normalizedAuthToken) {
      return;
    }

    previousAuthTokenRef.current = normalizedAuthToken;
    resetFormState();
  }, [normalizedAuthToken, resetFormState]);

  const setAmountText = useCallback((raw: string) => {
    if (isSubmittingRef.current) {
      return;
    }
    const formatted = formatAmountInput(raw);
    amountTextRef.current = formatted;
    setAmountTextState(formatted);
    setFieldErrors((prev) =>
      prev.amount ? { ...prev, amount: undefined } : prev
    );
    setFormError(null);
  }, []);

  const setMerchant = useCallback((value: string) => {
    if (isSubmittingRef.current) {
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
    if (isSubmittingRef.current) {
      return;
    }
    spentOnRef.current = value;
    setSpentOnState(value);
    setFieldErrors((prev) =>
      prev.spent_on ? { ...prev, spent_on: undefined } : prev
    );
    setFormError(null);
  }, []);

  const selectToday = useCallback(() => {
    setSpentOn(getTodayLocalDateRef.current());
  }, [setSpentOn]);

  const selectYesterday = useCallback(() => {
    const today = getTodayLocalDateRef.current();
    setSpentOn(shiftCalendarDate(today, -1));
  }, [setSpentOn]);

  const submit = useCallback(async () => {
    // Synchronous double-tap guard before any validation or await.
    if (isSubmittingRef.current) {
      return;
    }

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
      nextFieldErrors.spent_on = 'Tanggal tidak valid. Gunakan format YYYY-MM-DD.';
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

    // Lock synchronously before starting the async network request.
    isSubmittingRef.current = true;
    const generation = formGenerationRef.current;
    const submittedToken = normalizedAuthToken;

    if (pendingRequestIdRef.current === null) {
      pendingRequestIdRef.current = createRequestId();
    }

    const payload: CreateManualExpensePayload = {
      request_id: pendingRequestIdRef.current,
      amount: parsedAmount.ok ? parsedAmount.amount : 0,
      merchant: trimmedMerchant,
      spent_on: trimmedDate,
    };

    abortInFlight();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setFieldErrors({});
    setFormError(null);
    setIsSubmitting(true);

    try {
      const result = await createExpense({
        apiUrl: normalizedApiUrl,
        authToken: submittedToken,
        payload,
        timeoutMs: requestTimeoutMs,
        signal: controller.signal,
      });

      if (!mountedRef.current || generation !== formGenerationRef.current) {
        return;
      }

      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      isSubmittingRef.current = false;
      setIsSubmitting(false);

      switch (result.kind) {
        case 'aborted':
          return;

        case 'saved':
          pendingRequestIdRef.current = null;
          setFieldErrors({});
          setFormError(null);
          onSaved?.(result.expense);
          return;

        case 'validation_error': {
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

          if (result.fieldErrors.request_id) {
            pendingRequestIdRef.current = null;
          }

          setFieldErrors(mappedFieldErrors);
          setFormError(
            result.fieldErrors.request_id ??
              (hasVisibleFieldError ? null : result.message)
          );
          return;
        }

        case 'session_expired':
          pendingRequestIdRef.current = null;
          setFormError(result.message);
          onSessionExpired?.(result.message, submittedToken);
          return;

        case 'timeout':
        case 'network_error':
        case 'server_error':
          // Keep pendingRequestIdRef intact so retries send the exact same request_id.
          setFormError(result.message);
          return;
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (generation === formGenerationRef.current) {
        isSubmittingRef.current = false;
        if (mountedRef.current) {
          setIsSubmitting(false);
        }
      }
    }
  }, [
    abortInFlight,
    apiUrl,
    createExpense,
    createRequestId,
    normalizedAuthToken,
    onSaved,
    onSessionExpired,
    requestTimeoutMs,
  ]);

  const todayDate = getTodayLocalDate();
  const yesterdayDate = shiftCalendarDate(todayDate, -1);

  return {
    amountText,
    merchant,
    spentOn,
    todayDate,
    yesterdayDate,
    fieldErrors,
    formError,
    isSubmitting,
    setAmountText,
    setMerchant,
    setSpentOn,
    selectToday,
    selectYesterday,
    submit,
    reset: resetFormState,
  };
}
