import { useCallback, useEffect, useRef, useState } from 'react';

import {
  extractTextFromImage,
  normalizeReceiptText,
  OcrError,
  type ImageTextExtractor,
} from '../services/ocr';
import {
  submitStrukText,
  type Pengeluaran,
  type SubmitStrukPayload,
} from '../services/strukApi';
import { formatLocalDate } from '../utils/date';
import { createRequestId as defaultCreateRequestId } from '../utils/uuid';

export type ManualFallbackReason =
  | 'ocr_empty'
  | 'ocr_failed'
  | 'nominal_tidak_terbaca'
  | 'isian_tidak_valid';

export type ReceiptFlowErrorKind =
  | 'network'
  | 'server'
  | 'config'
  | 'ocr_unsupported'
  | 'unsupported_share';

export type ReceiptFlowState =
  | { readonly status: 'idle' }
  | { readonly status: 'reading_ocr' }
  | { readonly status: 'submitting'; readonly idPermintaan: string }
  | { readonly status: 'saved'; readonly pengeluaran: Pengeluaran }
  | {
      readonly status: 'duplicate';
      readonly pesan: string;
      readonly existingPengeluaran: Pengeluaran;
      readonly idPermintaan: string;
    }
  | {
      readonly status: 'manual_fallback';
      readonly reason: ManualFallbackReason;
      readonly pesan: string;
    }
  | {
      readonly status: 'auth_required';
      readonly pesan: string;
    }
  | {
      readonly status: 'error';
      readonly kind: ReceiptFlowErrorKind;
      readonly pesan: string;
      readonly canRetry: boolean;
      readonly idPermintaan?: string;
    };

export interface UseReceiptShareFlowOptions {
  readonly apiUrl: string | null;
  readonly authToken: string | null;
  readonly extractText?: ImageTextExtractor;
  readonly submitStruk?: typeof submitStrukText;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly onSessionExpired?: (message: string) => void;
  readonly onOpenManualInput?: (reason: ManualFallbackReason) => void;
}

export interface ReceiptShareFlowController {
  readonly state: ReceiptFlowState;
  readonly processSharedImage: (imageUri: string) => Promise<void>;
  readonly confirmDuplicate: () => Promise<void>;
  readonly cancelDuplicate: () => void;
  readonly retry: () => Promise<void>;
  readonly reportUnsupportedShare: (message?: string) => void;
  readonly reset: () => void;
}

const DEFAULT_AUTH_REQUIRED_MESSAGE =
  'Kamu belum masuk ke akun Strugo. Masuk dengan Google terlebih dahulu untuk mencatat struk.';
const DEFAULT_CONFIG_ERROR_MESSAGE =
  'Alamat server belum diatur. Lengkapi EXPO_PUBLIC_API_URL terlebih dahulu.';
const DEFAULT_OCR_EMPTY_MESSAGE =
  'Teks pada gambar struk tidak terbaca. Isi pengeluaran secara manual, ya.';
const DEFAULT_OCR_FAILED_MESSAGE =
  'Gagal membaca teks dari gambar struk di HP. Isi pengeluaran secara manual, ya.';
const DEFAULT_UNSUPPORTED_SHARE_MESSAGE =
  'Hanya gambar struk yang dapat dibagikan ke Strugo.';

export function useReceiptShareFlow({
  apiUrl,
  authToken,
  extractText = extractTextFromImage,
  submitStruk = submitStrukText,
  createRequestId = defaultCreateRequestId,
  getTodayLocalDate = formatLocalDate,
  onSessionExpired,
  onOpenManualInput,
}: UseReceiptShareFlowOptions): ReceiptShareFlowController {
  const [state, setState] = useState<ReceiptFlowState>({ status: 'idle' });
  const pendingSubmissionRef = useRef<SubmitStrukPayload | null>(null);
  const runIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingSubmissionRef.current = null;
    };
  }, []);

  const discardPendingText = useCallback(() => {
    pendingSubmissionRef.current = null;
  }, []);

  const sendPayload = useCallback(
    async (payload: SubmitStrukPayload, runId: number) => {
      const normalizedApiUrl = apiUrl?.trim() ?? '';
      if (!normalizedApiUrl) {
        discardPendingText();
        if (mountedRef.current && runId === runIdRef.current) {
          setState({
            status: 'error',
            kind: 'config',
            pesan: DEFAULT_CONFIG_ERROR_MESSAGE,
            canRetry: false,
          });
        }
        return;
      }

      const normalizedToken = authToken?.trim() ?? '';
      if (!normalizedToken) {
        discardPendingText();
        if (mountedRef.current && runId === runIdRef.current) {
          setState({
            status: 'auth_required',
            pesan: DEFAULT_AUTH_REQUIRED_MESSAGE,
          });
        }
        return;
      }

      pendingSubmissionRef.current = payload;
      if (mountedRef.current && runId === runIdRef.current) {
        setState({
          status: 'submitting',
          idPermintaan: payload.id_permintaan,
        });
      }

      const result = await submitStruk({
        apiUrl: normalizedApiUrl,
        authToken: normalizedToken,
        payload,
      });

      if (!mountedRef.current || runId !== runIdRef.current) {
        return;
      }

      switch (result.kind) {
        case 'saved':
          discardPendingText();
          setState({
            status: 'saved',
            pengeluaran: result.pengeluaran,
          });
          return;

        case 'duplicate':
          setState({
            status: 'duplicate',
            pesan: result.pesan,
            existingPengeluaran: result.pengeluaran,
            idPermintaan: payload.id_permintaan,
          });
          return;

        case 'manual_fallback':
          discardPendingText();
          setState({
            status: 'manual_fallback',
            reason: result.kode,
            pesan: result.pesan,
          });
          onOpenManualInput?.(result.kode);
          return;

        case 'session_expired':
          discardPendingText();
          setState({
            status: 'auth_required',
            pesan: result.pesan,
          });
          onSessionExpired?.(result.pesan);
          return;

        case 'network_error':
          setState({
            status: 'error',
            kind: 'network',
            pesan: result.pesan,
            canRetry: true,
            idPermintaan: payload.id_permintaan,
          });
          return;

        case 'server_error':
          setState({
            status: 'error',
            kind: 'server',
            pesan: result.pesan,
            canRetry: true,
            idPermintaan: payload.id_permintaan,
          });
          return;
      }
    },
    [
      apiUrl,
      authToken,
      discardPendingText,
      onOpenManualInput,
      onSessionExpired,
      submitStruk,
    ]
  );

  const processSharedImage = useCallback(
    async (imageUri: string) => {
      const runId = runIdRef.current + 1;
      runIdRef.current = runId;
      discardPendingText();

      const normalizedApiUrl = apiUrl?.trim() ?? '';
      if (!normalizedApiUrl) {
        setState({
          status: 'error',
          kind: 'config',
          pesan: DEFAULT_CONFIG_ERROR_MESSAGE,
          canRetry: false,
        });
        return;
      }

      const normalizedToken = authToken?.trim() ?? '';
      if (!normalizedToken) {
        setState({
          status: 'auth_required',
          pesan: DEFAULT_AUTH_REQUIRED_MESSAGE,
        });
        return;
      }

      setState({ status: 'reading_ocr' });

      let extractedText: string;
      try {
        const rawText = await extractText(imageUri);
        extractedText = normalizeReceiptText(rawText);
      } catch (error) {
        if (!mountedRef.current || runId !== runIdRef.current) {
          return;
        }
        discardPendingText();

        if (error instanceof OcrError && error.code === 'UNSUPPORTED_RUNTIME') {
          setState({
            status: 'error',
            kind: 'ocr_unsupported',
            pesan: error.message,
            canRetry: false,
          });
          return;
        }

        setState({
          status: 'manual_fallback',
          reason: 'ocr_failed',
          pesan:
            error instanceof OcrError
              ? error.message
              : DEFAULT_OCR_FAILED_MESSAGE,
        });
        onOpenManualInput?.('ocr_failed');
        return;
      }

      if (!mountedRef.current || runId !== runIdRef.current) {
        return;
      }

      if (extractedText.length === 0) {
        discardPendingText();
        setState({
          status: 'manual_fallback',
          reason: 'ocr_empty',
          pesan: DEFAULT_OCR_EMPTY_MESSAGE,
        });
        onOpenManualInput?.('ocr_empty');
        return;
      }

      const payload: SubmitStrukPayload = {
        id_permintaan: createRequestId(),
        teks: extractedText,
        tanggal_hari_ini: getTodayLocalDate(),
        simpan_walau_mirip: false,
      };

      await sendPayload(payload, runId);
    },
    [
      apiUrl,
      authToken,
      createRequestId,
      discardPendingText,
      extractText,
      getTodayLocalDate,
      onOpenManualInput,
      sendPayload,
    ]
  );

  const confirmDuplicate = useCallback(async () => {
    const pending = pendingSubmissionRef.current;
    if (!pending) {
      return;
    }

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;

    const confirmedPayload: SubmitStrukPayload = {
      ...pending,
      simpan_walau_mirip: true,
    };

    await sendPayload(confirmedPayload, runId);
  }, [sendPayload]);

  const retry = useCallback(async () => {
    const pending = pendingSubmissionRef.current;
    if (!pending) {
      return;
    }

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;

    await sendPayload(pending, runId);
  }, [sendPayload]);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    discardPendingText();
    setState({ status: 'idle' });
  }, [discardPendingText]);

  const cancelDuplicate = useCallback(() => {
    reset();
  }, [reset]);

  const reportUnsupportedShare = useCallback(
    (message?: string) => {
      runIdRef.current += 1;
      discardPendingText();
      setState({
        status: 'error',
        kind: 'unsupported_share',
        pesan: message?.trim() || DEFAULT_UNSUPPORTED_SHARE_MESSAGE,
        canRetry: false,
      });
    },
    [discardPendingText]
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
