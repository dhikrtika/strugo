import { useEffect } from 'react';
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
import { extractSharedImage } from './src/services/shareIntent';
import { type submitStrukText } from './src/services/strukApi';

const FALLBACK_METRICS: Metrics = {
  frame: { x: 0, y: 0, width: 0, height: 0 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

export interface AppProps {
  readonly authToken?: string | null;
  readonly extractText?: ImageTextExtractor;
  readonly submitStruk?: typeof submitStrukText;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly onSessionExpired?: (message: string) => void;
  readonly onOpenManualInput?: (reason: ManualFallbackReason) => void;
}

export function StrugoApp({
  authToken = null,
  extractText,
  submitStruk,
  createRequestId,
  getTodayLocalDate,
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
    submitStruk,
    createRequestId,
    getTodayLocalDate,
    onSessionExpired,
    onOpenManualInput,
  });

  useEffect(() => {
    if (!hasShareIntent) {
      return;
    }

    const sharedImage = extractSharedImage(shareIntent);
    resetShareIntent();

    if (sharedImage) {
      void processSharedImage(sharedImage.uri);
    } else {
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
        onConfirmDuplicate={() => {
          void confirmDuplicate();
        }}
        onCancelDuplicate={cancelDuplicate}
        onRetryReceipt={() => {
          void retry();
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
