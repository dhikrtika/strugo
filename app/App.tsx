import { useEffect, useRef } from 'react';
import { StatusBar } from 'expo-status-bar';
import { useShareIntent } from 'expo-share-intent';
import {
  SafeAreaProvider,
  initialWindowMetrics,
  type Metrics,
} from 'react-native-safe-area-context';

import { resolveEnv } from './src/config/env';
import {
  useReceiptShareFlow,
  type ManualFallbackReason,
} from './src/hooks/useReceiptShareFlow';
import { HomeScreen } from './src/screens/HomeScreen';
import { type ImageTextExtractor } from './src/services/ocr';
import {
  deleteCachedReceiptImage,
  type CachedReceiptCleanup,
} from './src/services/receiptCache';
import {
  extractAllSharedFileUris,
  extractSharedImage,
  getShareIntentFingerprint,
} from './src/services/shareIntent';
import { type submitReceiptText } from './src/services/strukApi';

const FALLBACK_METRICS: Metrics = {
  frame: { x: 0, y: 0, width: 0, height: 0 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

export interface AppProps {
  readonly authToken?: string | null;
  readonly extractText?: ImageTextExtractor;
  readonly submitReceipt?: typeof submitReceiptText;
  readonly cleanupCachedImage?: CachedReceiptCleanup;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly onSessionExpired?: (message: string) => void;
  readonly onOpenManualInput?: (reason: ManualFallbackReason) => void;
}

export function StrugoApp({
  authToken = null,
  extractText,
  submitReceipt,
  cleanupCachedImage = deleteCachedReceiptImage,
  createRequestId,
  getTodayLocalDate,
  requestTimeoutMs,
  onSessionExpired,
  onOpenManualInput,
}: AppProps = {}) {
  const envResult = resolveEnv();
  const {
    hasShareIntent,
    shareIntent,
    resetShareIntent,
    error: shareIntentError,
  } = useShareIntent({
    resetOnBackground: false,
  });

  // Tracks the last consumed ShareIntent payload while hasShareIntent stays active so
  // duplicate deliveries of the same Share event are ignored, while resetting once
  // hasShareIntent returns to false allows intentional re-shares of the same image.
  const lastHandledShareFingerprintRef = useRef<string | null>(null);
  const cleanupCachedImageRef = useRef(cleanupCachedImage);

  useEffect(() => {
    cleanupCachedImageRef.current = cleanupCachedImage;
  }, [cleanupCachedImage]);

  const {
    state: receiptState,
    processSharedImage,
    confirmDuplicate,
    cancelDuplicate,
    retry,
    reportUnsupportedShare,
    reset,
  } = useReceiptShareFlow({
    apiUrl: envResult.ok ? envResult.env.apiUrl : null,
    authToken,
    extractText,
    submitReceipt,
    cleanupCachedImage,
    createRequestId,
    getTodayLocalDate,
    requestTimeoutMs,
    onSessionExpired,
    onOpenManualInput,
  });

  useEffect(() => {
    if (!hasShareIntent) {
      lastHandledShareFingerprintRef.current = null;
      return;
    }

    const fingerprint = getShareIntentFingerprint(shareIntent);
    if (
      fingerprint.length > 0 &&
      lastHandledShareFingerprintRef.current === fingerprint
    ) {
      return;
    }

    lastHandledShareFingerprintRef.current = fingerprint || '__empty__';

    const sharedImage = extractSharedImage(shareIntent);
    const allSharedFileUris = extractAllSharedFileUris(shareIntent);
    resetShareIntent();

    if (sharedImage) {
      for (const fileUri of allSharedFileUris) {
        if (fileUri !== sharedImage.uri) {
          void cleanupCachedImageRef.current(fileUri);
        }
      }
      void processSharedImage(sharedImage.uri);
    } else {
      for (const fileUri of allSharedFileUris) {
        void cleanupCachedImageRef.current(fileUri);
      }
      reportUnsupportedShare();
    }
  }, [
    hasShareIntent,
    processSharedImage,
    reportUnsupportedShare,
    resetShareIntent,
    shareIntent,
  ]);

  useEffect(() => {
    if (!shareIntentError) {
      return;
    }

    lastHandledShareFingerprintRef.current = null;
    resetShareIntent();
    reportUnsupportedShare(
      'Gagal menerima gambar dari menu Bagikan. Coba bagikan ulang gambar struk.'
    );
  }, [reportUnsupportedShare, resetShareIntent, shareIntentError]);

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics ?? FALLBACK_METRICS}>
      <HomeScreen
        envResult={envResult}
        receiptState={receiptState}
        onConfirmDuplicate={(flowId) => {
          void confirmDuplicate(flowId);
        }}
        onCancelDuplicate={(flowId) => {
          cancelDuplicate(flowId);
        }}
        onRetryReceipt={(flowId) => {
          void retry(flowId);
        }}
        onDismissReceipt={reset}
        onManualInputPress={onOpenManualInput}
      />
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}

export default function App() {
  return <StrugoApp />;
}
