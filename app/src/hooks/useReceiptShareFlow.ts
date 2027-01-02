import { useCallback, useEffect, useRef, useState } from 'react';

import {
  extractTextFromImage,
  isReceiptTextTooLong,
  normalizeReceiptText,
  OcrError,
  type ImageTextExtractor,
} from '../services/ocr';
import {
  deleteCachedReceiptImage,
  type CachedReceiptCleanup,
} from '../services/receiptCache';
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  submitReceiptText,
  type ExpenseRecord,
  type SubmitReceiptPayload,
} from '../services/strukApi';
import {
  validateSharedImageFile,
  type SharedImageValidationResult,
} from '../services/shareIntent';
import { formatLocalDate } from '../utils/date';
import { createRequestId as defaultCreateRequestId } from '../utils/uuid';

export type ManualFallbackReason =
  | 'ocr_empty'
  | 'ocr_too_long'
  | 'ocr_failed'
  | 'amount_not_found'
  | 'validation_error';

export type ReceiptFlowErrorKind =
  | 'network'
  | 'timeout'
  | 'server'
  | 'validation'
  | 'config'
  | 'ocr_unsupported'
  | 'unsupported_share';

export type ReceiptFlowState =
  | { readonly status: 'idle' }
  | { readonly status: 'reading_ocr'; readonly flowId: number }
  | {
      readonly status: 'submitting';
      readonly flowId: number;
      readonly requestId: string;
    }
  | {
      readonly status: 'saved';
      readonly flowId: number;
      readonly expense: ExpenseRecord;
    }
  | {
      readonly status: 'duplicate';
      readonly flowId: number;
      readonly message: string;
      readonly existingExpense: ExpenseRecord;
      readonly requestId: string;
    }
  | {
      readonly status: 'manual_fallback';
      readonly flowId: number;
      readonly reason: ManualFallbackReason;
      readonly message: string;
    }
  | {
      readonly status: 'auth_required';
      readonly flowId: number;
      readonly message: string;
    }
  | {
      readonly status: 'error';
      readonly flowId: number;
      readonly kind: ReceiptFlowErrorKind;
      readonly message: string;
      readonly canRetry: boolean;
      readonly requestId?: string;
    };

export interface UseReceiptShareFlowOptions {
  readonly apiUrl: string | null;
  readonly authToken: string | null;
  readonly extractText?: ImageTextExtractor;
  readonly submitReceipt?: typeof submitReceiptText;
  readonly validateImageFile?: (
    imageUri: string
  ) => Promise<SharedImageValidationResult>;
  readonly cleanupCachedImage?: CachedReceiptCleanup;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly onSessionExpired?: (message: string, rejectedToken: string) => void;
  readonly onOpenManualInput?: (reason: ManualFallbackReason) => void;
}

export interface ReceiptShareFlowController {
  readonly state: ReceiptFlowState;
  readonly processSharedImage: (imageUri: string) => Promise<void>;
  readonly confirmDuplicate: (expectedFlowId?: number) => Promise<void>;
  readonly cancelDuplicate: (expectedFlowId?: number) => void;
  readonly retry: (expectedFlowId?: number) => Promise<void>;
  readonly reportUnsupportedShare: (message?: string) => void;
  readonly reset: () => void;
}

const DEFAULT_AUTH_REQUIRED_MESSAGE =
  'Masuk dulu untuk menyimpan struk. Setelah masuk, bagikan ulang struk ini ke Strugo.';
const DEFAULT_CONFIG_ERROR_MESSAGE =
  'Alamat server belum diatur. Lengkapi EXPO_PUBLIC_API_URL terlebih dahulu.';
const DEFAULT_OCR_EMPTY_MESSAGE =
  'Teks pada gambar struk tidak terbaca. Isi pengeluaran secara manual, ya.';
const DEFAULT_OCR_TOO_LONG_MESSAGE =
  'Teks pada gambar struk terlalu panjang untuk dibaca otomatis. Isi pengeluaran secara manual, ya.';
const DEFAULT_OCR_FAILED_MESSAGE =
  'Gagal membaca teks dari gambar struk di HP. Isi pengeluaran secara manual, ya.';
const DEFAULT_UNSUPPORTED_SHARE_MESSAGE =
  'Hanya gambar struk yang dapat dibagikan ke Strugo.';
const OVERSIZED_SHARED_IMAGE_MESSAGE =
  'Ukuran gambar terlalu besar. Pilih gambar struk di bawah 20 MB.';
const INVALID_SHARED_IMAGE_MESSAGE =
  'File yang dibagikan bukan gambar struk yang valid.';

export function useReceiptShareFlow({
  apiUrl,
  authToken,
  extractText = extractTextFromImage,
  submitReceipt = submitReceiptText,
  validateImageFile = validateSharedImageFile,
  cleanupCachedImage = deleteCachedReceiptImage,
  createRequestId = defaultCreateRequestId,
  getTodayLocalDate = formatLocalDate,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  onSessionExpired,
  onOpenManualInput,
}: UseReceiptShareFlowOptions): ReceiptShareFlowController {
  const [state, setState] = useState<ReceiptFlowState>({ status: 'idle' });
  const currentStateRef = useRef<ReceiptFlowState>({ status: 'idle' });
  const pendingSubmissionRef = useRef<SubmitReceiptPayload | null>(null);
  const activeImageUriRef = useRef<string | null>(null);
  const inFlightImageUriRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isSubmittingRef = useRef(false);
  const flowIdRef = useRef(0);
  const mountedRef = useRef(true);

  const normalizedAuthToken = authToken?.trim() || null;
  const previousAuthTokenRef = useRef<string | null>(normalizedAuthToken);
  const cleanupCachedImageRef = useRef(cleanupCachedImage);

  useEffect(() => {
    cleanupCachedImageRef.current = cleanupCachedImage;
  }, [cleanupCachedImage]);

  const commitState = useCallback((nextState: ReceiptFlowState) => {
    currentStateRef.current = nextState;
    setState(nextState);
  }, []);

  const cleanupActiveImage = useCallback(() => {
    const activeUri = activeImageUriRef.current;
    if (activeUri) {
      activeImageUriRef.current = null;
      void cleanupCachedImageRef.current(activeUri);
    }
  }, []);

  const abortInFlightRequest = useCallback(() => {
    const controller = abortControllerRef.current;
    if (controller) {
      abortControllerRef.current = null;
      controller.abort();
    }
  }, []);

  const discardPendingSubmission = useCallback(() => {
    pendingSubmissionRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      flowIdRef.current += 1;
      isSubmittingRef.current = false;
      inFlightImageUriRef.current = null;
      abortInFlightRequest();
      discardPendingSubmission();
      cleanupActiveImage();
    };
  }, [abortInFlightRequest, cleanupActiveImage, discardPendingSubmission]);

  // Clear all flow state, abort in-flight requests, and discard pending receipt text
  // whenever the authenticated session changes (sign-out or account switch).
  useEffect(() => {
    if (previousAuthTokenRef.current === normalizedAuthToken) {
      return;
    }

    previousAuthTokenRef.current = normalizedAuthToken;
    flowIdRef.current += 1;
    isSubmittingRef.current = false;
    inFlightImageUriRef.current = null;
    abortInFlightRequest();
    discardPendingSubmission();
    cleanupActiveImage();
    commitState({ status: 'idle' });
  }, [
    abortInFlightRequest,
    cleanupActiveImage,
    commitState,
    discardPendingSubmission,
    normalizedAuthToken,
  ]);

  const sendPayload = useCallback(
    async (payload: SubmitReceiptPayload, flowId: number) => {
      const normalizedApiUrl = apiUrl?.trim() ?? '';
      if (!normalizedApiUrl) {
        isSubmittingRef.current = false;
        inFlightImageUriRef.current = null;
        discardPendingSubmission();
        if (mountedRef.current && flowId === flowIdRef.current) {
          commitState({
            status: 'error',
            flowId,
            kind: 'config',
            message: DEFAULT_CONFIG_ERROR_MESSAGE,
            canRetry: false,
          });
        }
        return;
      }

      if (!normalizedAuthToken) {
        isSubmittingRef.current = false;
        inFlightImageUriRef.current = null;
        discardPendingSubmission();
        if (mountedRef.current && flowId === flowIdRef.current) {
          commitState({
            status: 'auth_required',
            flowId,
            message: DEFAULT_AUTH_REQUIRED_MESSAGE,
          });
        }
        return;
      }

      abortInFlightRequest();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      isSubmittingRef.current = true;
      pendingSubmissionRef.current = payload;
      const requestToken = normalizedAuthToken;

      if (mountedRef.current && flowId === flowIdRef.current) {
        commitState({
          status: 'submitting',
          flowId,
          requestId: payload.request_id,
        });
      }

      try {
        const result = await submitReceipt({
          apiUrl: normalizedApiUrl,
          authToken: requestToken,
          payload,
          timeoutMs: requestTimeoutMs,
          signal: controller.signal,
        });

        if (!mountedRef.current || flowId !== flowIdRef.current) {
          return;
        }

        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        isSubmittingRef.current = false;
        inFlightImageUriRef.current = null;

        switch (result.kind) {
          case 'aborted':
            return;

          case 'saved':
            discardPendingSubmission();
            commitState({
              status: 'saved',
              flowId,
              expense: result.expense,
            });
            return;

          case 'duplicate':
            commitState({
              status: 'duplicate',
              flowId,
              message: result.message,
              existingExpense: result.expense,
              requestId: payload.request_id,
            });
            return;

          case 'manual_fallback':
            discardPendingSubmission();
            commitState({
              status: 'manual_fallback',
              flowId,
              reason: result.code,
              message: result.message,
            });
            onOpenManualInput?.(result.code);
            return;

          case 'validation_error':
            discardPendingSubmission();
            commitState({
              status: 'error',
              flowId,
              kind: 'validation',
              message: result.message,
              canRetry: false,
            });
            return;

          case 'session_expired':
            discardPendingSubmission();
            commitState({
              status: 'auth_required',
              flowId,
              message: result.message,
            });
            onSessionExpired?.(result.message, requestToken);
            return;

          case 'timeout':
            commitState({
              status: 'error',
              flowId,
              kind: 'timeout',
              message: result.message,
              canRetry: true,
              requestId: payload.request_id,
            });
            return;

          case 'network_error':
            commitState({
              status: 'error',
              flowId,
              kind: 'network',
              message: result.message,
              canRetry: true,
              requestId: payload.request_id,
            });
            return;

          case 'server_error':
            if (!result.retryable) {
              discardPendingSubmission();
            }
            commitState({
              status: 'error',
              flowId,
              kind: 'server',
              message: result.message,
              canRetry: result.retryable,
              ...(result.retryable ? { requestId: payload.request_id } : {}),
            });
            return;
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (flowId === flowIdRef.current) {
          isSubmittingRef.current = false;
          inFlightImageUriRef.current = null;
        }
      }
    },
    [
      abortInFlightRequest,
      apiUrl,
      commitState,
      discardPendingSubmission,
      normalizedAuthToken,
      onOpenManualInput,
      onSessionExpired,
      requestTimeoutMs,
      submitReceipt,
    ]
  );

  const processSharedImage = useCallback(
    async (imageUri: string) => {
      const trimmedUri = imageUri.trim();
      const activeStatus = currentStateRef.current.status;
      if (
        trimmedUri.length > 0 &&
        inFlightImageUriRef.current === trimmedUri &&
        (activeStatus === 'reading_ocr' || activeStatus === 'submitting')
      ) {
        return;
      }

      const flowId = flowIdRef.current + 1;
      flowIdRef.current = flowId;
      isSubmittingRef.current = false;
      abortInFlightRequest();
      discardPendingSubmission();
      cleanupActiveImage();

      const normalizedApiUrl = apiUrl?.trim() ?? '';
      if (!normalizedApiUrl) {
        inFlightImageUriRef.current = null;
        if (trimmedUri) {
          void cleanupCachedImageRef.current(trimmedUri);
        }
        commitState({
          status: 'error',
          flowId,
          kind: 'config',
          message: DEFAULT_CONFIG_ERROR_MESSAGE,
          canRetry: false,
        });
        return;
      }

      if (!normalizedAuthToken) {
        inFlightImageUriRef.current = null;
        if (trimmedUri) {
          void cleanupCachedImageRef.current(trimmedUri);
        }
        commitState({
          status: 'auth_required',
          flowId,
          message: DEFAULT_AUTH_REQUIRED_MESSAGE,
        });
        return;
      }

      activeImageUriRef.current = trimmedUri || null;
      inFlightImageUriRef.current = trimmedUri || null;
      commitState({ status: 'reading_ocr', flowId });

      if (trimmedUri) {
        let validation: SharedImageValidationResult;
        try {
          validation = await validateImageFile(trimmedUri);
        } catch {
          validation = { valid: false, reason: 'unavailable' };
        }

        if (!mountedRef.current || flowId !== flowIdRef.current) {
          return;
        }

        if (!validation.valid) {
          inFlightImageUriRef.current = null;
          cleanupActiveImage();
          commitState({
            status: 'error',
            flowId,
            kind: 'unsupported_share',
            message:
              validation.reason === 'oversized'
                ? OVERSIZED_SHARED_IMAGE_MESSAGE
                : INVALID_SHARED_IMAGE_MESSAGE,
            canRetry: false,
          });
          return;
        }
      }

      let extractedText: string;
      try {
        const rawText = await extractText(trimmedUri);
        extractedText = normalizeReceiptText(rawText);
      } catch (error) {
        if (!mountedRef.current || flowId !== flowIdRef.current) {
          return;
        }
        inFlightImageUriRef.current = null;
        discardPendingSubmission();

        if (error instanceof OcrError && error.code === 'UNSUPPORTED_RUNTIME') {
          commitState({
            status: 'error',
            flowId,
            kind: 'ocr_unsupported',
            message: error.message,
            canRetry: false,
          });
          return;
        }

        commitState({
          status: 'manual_fallback',
          flowId,
          reason: 'ocr_failed',
          message:
            error instanceof OcrError
              ? error.message
              : DEFAULT_OCR_FAILED_MESSAGE,
        });
        onOpenManualInput?.('ocr_failed');
        return;
      } finally {
        if (trimmedUri) {
          if (activeImageUriRef.current === trimmedUri) {
            activeImageUriRef.current = null;
          }
          void cleanupCachedImageRef.current(trimmedUri);
        }
      }

      if (!mountedRef.current || flowId !== flowIdRef.current) {
        return;
      }

      if (extractedText.length === 0) {
        inFlightImageUriRef.current = null;
        discardPendingSubmission();
        commitState({
          status: 'manual_fallback',
          flowId,
          reason: 'ocr_empty',
          message: DEFAULT_OCR_EMPTY_MESSAGE,
        });
        onOpenManualInput?.('ocr_empty');
        return;
      }

      if (isReceiptTextTooLong(extractedText)) {
        inFlightImageUriRef.current = null;
        discardPendingSubmission();
        commitState({
          status: 'manual_fallback',
          flowId,
          reason: 'ocr_too_long',
          message: DEFAULT_OCR_TOO_LONG_MESSAGE,
        });
        onOpenManualInput?.('ocr_too_long');
        return;
      }

      const payload: SubmitReceiptPayload = {
        request_id: createRequestId(),
        text: extractedText,
        today: getTodayLocalDate(),
        allow_duplicate: false,
      };

      await sendPayload(payload, flowId);
    },
    [
      abortInFlightRequest,
      apiUrl,
      cleanupActiveImage,
      commitState,
      createRequestId,
      discardPendingSubmission,
      extractText,
      getTodayLocalDate,
      normalizedAuthToken,
      onOpenManualInput,
      sendPayload,
      validateImageFile,
    ]
  );

  const confirmDuplicate = useCallback(
    async (expectedFlowId?: number) => {
      const pending = pendingSubmissionRef.current;
      const activeFlowId = flowIdRef.current;
      if (
        !pending ||
        isSubmittingRef.current ||
        currentStateRef.current.status !== 'duplicate' ||
        (expectedFlowId !== undefined && expectedFlowId !== activeFlowId)
      ) {
        return;
      }

      // Lock synchronously before awaiting to block double-taps.
      isSubmittingRef.current = true;
      const confirmedPayload: SubmitReceiptPayload = {
        ...pending,
        allow_duplicate: true,
      };

      await sendPayload(confirmedPayload, activeFlowId);
    },
    [sendPayload]
  );

  const retry = useCallback(
    async (expectedFlowId?: number) => {
      const pending = pendingSubmissionRef.current;
      const activeFlowId = flowIdRef.current;
      const current = currentStateRef.current;
      if (
        !pending ||
        isSubmittingRef.current ||
        current.status !== 'error' ||
        !current.canRetry ||
        (expectedFlowId !== undefined && expectedFlowId !== activeFlowId)
      ) {
        return;
      }

      // Lock synchronously before awaiting to block double-taps.
      isSubmittingRef.current = true;
      await sendPayload(pending, activeFlowId);
    },
    [sendPayload]
  );

  const reset = useCallback(() => {
    flowIdRef.current += 1;
    isSubmittingRef.current = false;
    inFlightImageUriRef.current = null;
    abortInFlightRequest();
    discardPendingSubmission();
    cleanupActiveImage();
    commitState({ status: 'idle' });
  }, [
    abortInFlightRequest,
    cleanupActiveImage,
    commitState,
    discardPendingSubmission,
  ]);

  const cancelDuplicate = useCallback(
    (expectedFlowId?: number) => {
      const activeFlowId = flowIdRef.current;
      if (
        currentStateRef.current.status !== 'duplicate' ||
        (expectedFlowId !== undefined && expectedFlowId !== activeFlowId)
      ) {
        return;
      }

      reset();
    },
    [reset]
  );

  const reportUnsupportedShare = useCallback(
    (message?: string) => {
      const flowId = flowIdRef.current + 1;
      flowIdRef.current = flowId;
      isSubmittingRef.current = false;
      inFlightImageUriRef.current = null;
      abortInFlightRequest();
      discardPendingSubmission();
      cleanupActiveImage();
      commitState({
        status: 'error',
        flowId,
        kind: 'unsupported_share',
        message: message?.trim() || DEFAULT_UNSUPPORTED_SHARE_MESSAGE,
        canRetry: false,
      });
    },
    [
      abortInFlightRequest,
      cleanupActiveImage,
      commitState,
      discardPendingSubmission,
    ]
  );

  return {
    state,
    processSharedImage,
    confirmDuplicate,
    cancelDuplicate,
    retry,
    reportUnsupportedShare,
    reset,
  };
}
