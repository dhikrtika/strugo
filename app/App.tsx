import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useShareIntent } from 'expo-share-intent';
import {
  SafeAreaProvider,
  SafeAreaView,
  initialWindowMetrics,
  type Metrics,
} from 'react-native-safe-area-context';

import { resolveEnv } from './src/config/env';
import { useAuthSession } from './src/hooks/useAuthSession';
import {
  useReceiptShareFlow,
  type ManualFallbackReason,
} from './src/hooks/useReceiptShareFlow';
import { HomeScreen } from './src/screens/HomeScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { ManualExpenseScreen } from './src/screens/ManualExpenseScreen';
import {
  type loginWithGoogle,
  type logoutSession,
} from './src/services/authApi';
import {
  type createManualExpense,
  type ManualExpenseRecord,
} from './src/services/expenseApi';
import { type GoogleSignInResult } from './src/services/googleAuth';
import { type ImageTextExtractor } from './src/services/ocr';
import {
  deleteCachedReceiptImage,
  type CachedReceiptCleanup,
} from './src/services/receiptCache';
import { type AuthSession } from './src/services/sessionStorage';
import {
  extractAllSharedFileUris,
  extractSharedImage,
  getShareIntentFingerprint,
} from './src/services/shareIntent';
import { type submitReceiptText } from './src/services/strukApi';
import { colors, layout, spacing, typography } from './src/theme/tokens';

const FALLBACK_METRICS: Metrics = {
  frame: { x: 0, y: 0, width: 0, height: 0 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const INJECTED_SESSION_EXPIRY = '2099-01-01T00:00:00Z';
const SIGNED_OUT_SHARE_NOTICE =
  'Masuk dulu untuk menyimpan struk. Setelah masuk, bagikan ulang struk ini ke Strugo.';
const DEFAULT_FALLBACK_BANNER_MESSAGE =
  'Nominal tidak terbaca. Isi sendiri, ya.';

type ManualExpenseModalState =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly fallbackBannerMessage: string | null;
      readonly openedFromReceiptFallback: boolean;
    };

type DeferredShareEvent =
  | { readonly kind: 'image'; readonly uri: string }
  | { readonly kind: 'unsupported'; readonly message?: string };

export interface AppProps {
  readonly authToken?: string | null;
  readonly loadStoredSession?: () => Promise<AuthSession | null>;
  readonly saveStoredSession?: (session: AuthSession) => Promise<void>;
  readonly clearStoredSession?: () => Promise<boolean | void>;
  readonly signInGoogleAccount?: (options: {
    readonly webClientId?: string;
  }) => Promise<GoogleSignInResult>;
  readonly signOutGoogleAccount?: (options?: {
    readonly webClientId?: string;
  }) => Promise<void>;
  readonly loginApi?: typeof loginWithGoogle;
  readonly logoutApi?: typeof logoutSession;
  readonly getNowMs?: () => number;
  readonly extractText?: ImageTextExtractor;
  readonly submitReceipt?: typeof submitReceiptText;
  readonly createManualExpenseApi?: typeof createManualExpense;
  readonly cleanupCachedImage?: CachedReceiptCleanup;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly googleSignOutWaitTimeoutMs?: number;
  readonly onSessionExpired?: (
    message: string,
    rejectedToken?: string
  ) => void;
  readonly onOpenManualInput?: (reason: ManualFallbackReason) => void;
}

export function StrugoApp({
  authToken,
  loadStoredSession,
  saveStoredSession,
  clearStoredSession,
  signInGoogleAccount,
  signOutGoogleAccount,
  loginApi,
  logoutApi,
  getNowMs,
  extractText,
  submitReceipt,
  createManualExpenseApi,
  cleanupCachedImage = deleteCachedReceiptImage,
  createRequestId,
  getTodayLocalDate,
  requestTimeoutMs,
  googleSignOutWaitTimeoutMs,
  onSessionExpired,
  onOpenManualInput,
}: AppProps = {}) {
  const envResult = resolveEnv();
  const apiUrl = envResult.ok ? envResult.env.apiUrl : null;
  const googleWebClientId = envResult.ok
    ? envResult.env.googleWebClientId
    : undefined;

  const initialSession = useMemo<AuthSession | null | undefined>(() => {
    if (authToken === undefined) {
      return undefined;
    }

    const trimmed = authToken?.trim() ?? '';
    if (trimmed.length === 0) {
      return null;
    }

    return {
      token: trimmed,
      expires_at: INJECTED_SESSION_EXPIRY,
    };
  }, [authToken]);

  const auth = useAuthSession({
    apiUrl,
    googleWebClientId,
    initialSession,
    loadStoredSession,
    saveStoredSession,
    clearStoredSession,
    signInGoogleAccount,
    signOutGoogleAccount,
    loginApi,
    logoutApi,
    getNowMs,
    requestTimeoutMs,
    googleSignOutWaitTimeoutMs,
  });

  const {
    status: authStatus,
    session: authSession,
    isSigningIn,
    isSigningOut,
    isRetryingClearStorage,
    banner: authBanner,
    signInWithGoogle,
    signOut,
    retryClearStoredSession,
    handleSessionExpired,
  } = auth;

  const [signedOutShareNotice, setSignedOutShareNotice] = useState<
    string | null
  >(null);
  const [manualExpenseModal, setManualExpenseModal] =
    useState<ManualExpenseModalState>({ open: false });
  const [lastSavedManualExpense, setLastSavedManualExpense] =
    useState<ManualExpenseRecord | null>(null);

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
  const manualExpenseOpenRef = useRef(false);
  const deferredShareRef = useRef<DeferredShareEvent | null>(null);

  manualExpenseOpenRef.current = manualExpenseModal.open;

  useEffect(() => {
    cleanupCachedImageRef.current = cleanupCachedImage;
  }, [cleanupCachedImage]);

  const discardDeferredShare = useCallback(() => {
    const pending = deferredShareRef.current;
    deferredShareRef.current = null;
    if (pending?.kind === 'image') {
      void cleanupCachedImageRef.current(pending.uri);
    }
  }, []);

  useEffect(() => {
    return () => {
      discardDeferredShare();
    };
  }, [discardDeferredShare]);

  const handleApiSessionExpired = useCallback(
    (message: string, rejectedToken: string) => {
      const didExpireActiveSession = handleSessionExpired(rejectedToken);
      if (didExpireActiveSession) {
        manualExpenseOpenRef.current = false;
        setManualExpenseModal({ open: false });
        setLastSavedManualExpense(null);
        discardDeferredShare();
        onSessionExpired?.(message, rejectedToken);
      }
    },
    [discardDeferredShare, handleSessionExpired, onSessionExpired]
  );

  const {
    state: receiptState,
    processSharedImage,
    confirmDuplicate,
    cancelDuplicate,
    retry,
    reportUnsupportedShare,
    reset: resetReceiptFlow,
  } = useReceiptShareFlow({
    apiUrl,
    authToken: authSession?.token ?? null,
    extractText,
    submitReceipt,
    cleanupCachedImage,
    createRequestId,
    getTodayLocalDate,
    requestTimeoutMs,
    onSessionExpired: handleApiSessionExpired,
    onOpenManualInput,
  });

  const flushDeferredShare = useCallback(() => {
    const pending = deferredShareRef.current;
    deferredShareRef.current = null;
    if (!pending) {
      return false;
    }

    if (pending.kind === 'image') {
      void processSharedImage(pending.uri);
    } else {
      reportUnsupportedShare(pending.message);
    }
    return true;
  }, [processSharedImage, reportUnsupportedShare]);

  const activeToken = authSession?.token ?? null;
  const prevAuthStatusRef = useRef(authStatus);
  const prevActiveTokenRef = useRef(activeToken);

  // Clear any stale share notice, receipt state, open manual expense form, or
  // deferred shared receipt on login, logout, or account switch transitions.
  useEffect(() => {
    const statusChanged = prevAuthStatusRef.current !== authStatus;
    const tokenChanged = prevActiveTokenRef.current !== activeToken;
    prevAuthStatusRef.current = authStatus;
    prevActiveTokenRef.current = activeToken;

    if (isSigningOut || authStatus !== 'signed_in' || tokenChanged) {
      manualExpenseOpenRef.current = false;
      setManualExpenseModal({ open: false });
      setLastSavedManualExpense(null);
      discardDeferredShare();
    }

    if (isSigningOut) {
      setSignedOutShareNotice(null);
      resetReceiptFlow();
      return;
    }

    if (statusChanged && authStatus === 'signed_in') {
      setSignedOutShareNotice(null);
      resetReceiptFlow();
    }
  }, [
    activeToken,
    authStatus,
    discardDeferredShare,
    isSigningOut,
    resetReceiptFlow,
  ]);

  useEffect(() => {
    if (!hasShareIntent) {
      lastHandledShareFingerprintRef.current = null;
      return;
    }

    if (authStatus === 'hydrating') {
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

    // Never start or retain Share processing while signing out or when not signed in.
    if (isSigningOut || authStatus !== 'signed_in') {
      for (const fileUri of allSharedFileUris) {
        void cleanupCachedImageRef.current(fileUri);
      }
      discardDeferredShare();
      resetReceiptFlow();

      if (!isSigningOut && authStatus === 'signed_out' && sharedImage) {
        setSignedOutShareNotice(SIGNED_OUT_SHARE_NOTICE);
      } else {
        setSignedOutShareNotice(null);
      }
      return;
    }

    // Defer incoming shared receipts while the manual expense form is open so
    // edits, in-flight submissions, and frozen request_id retries are never lost.
    if (manualExpenseOpenRef.current) {
      discardDeferredShare();
      if (sharedImage) {
        for (const fileUri of allSharedFileUris) {
          if (fileUri !== sharedImage.uri) {
            void cleanupCachedImageRef.current(fileUri);
          }
        }
        deferredShareRef.current = { kind: 'image', uri: sharedImage.uri };
      } else {
        for (const fileUri of allSharedFileUris) {
          void cleanupCachedImageRef.current(fileUri);
        }
        deferredShareRef.current = { kind: 'unsupported' };
      }
      return;
    }

    setLastSavedManualExpense(null);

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
    authStatus,
    discardDeferredShare,
    hasShareIntent,
    isSigningOut,
    processSharedImage,
    reportUnsupportedShare,
    resetReceiptFlow,
    resetShareIntent,
    shareIntent,
  ]);

  useEffect(() => {
    if (authStatus === 'hydrating' || !shareIntentError) {
      return;
    }

    lastHandledShareFingerprintRef.current = null;
    resetShareIntent();

    if (authStatus !== 'signed_in' || isSigningOut) {
      setSignedOutShareNotice(null);
      discardDeferredShare();
      resetReceiptFlow();
      return;
    }

    const shareErrorMessage =
      'Gagal menerima gambar dari menu Bagikan. Coba bagikan ulang gambar struk.';

    if (manualExpenseOpenRef.current) {
      discardDeferredShare();
      deferredShareRef.current = {
        kind: 'unsupported',
        message: shareErrorMessage,
      };
      return;
    }

    setLastSavedManualExpense(null);
    reportUnsupportedShare(shareErrorMessage);
  }, [
    authStatus,
    discardDeferredShare,
    isSigningOut,
    reportUnsupportedShare,
    resetReceiptFlow,
    resetShareIntent,
    shareIntentError,
  ]);

  const handleSignInPress = useCallback(() => {
    setSignedOutShareNotice(null);
    void signInWithGoogle();
  }, [signInWithGoogle]);

  const handleSignOut = useCallback(() => {
    setSignedOutShareNotice(null);
    manualExpenseOpenRef.current = false;
    setManualExpenseModal({ open: false });
    setLastSavedManualExpense(null);
    discardDeferredShare();
    resetReceiptFlow();
    void signOut();
  }, [discardDeferredShare, resetReceiptFlow, signOut]);

  const handleRetryClearStorage = useCallback(() => {
    void retryClearStoredSession();
  }, [retryClearStoredSession]);

  const handleOpenManualExpense = useCallback(() => {
    manualExpenseOpenRef.current = true;
    setManualExpenseModal({
      open: true,
      fallbackBannerMessage: null,
      openedFromReceiptFallback: false,
    });
  }, []);

  const handleOpenManualFromFallback = useCallback(
    (reason: ManualFallbackReason, message?: string) => {
      onOpenManualInput?.(reason);
      manualExpenseOpenRef.current = true;
      setManualExpenseModal({
        open: true,
        fallbackBannerMessage:
          message?.trim() || DEFAULT_FALLBACK_BANNER_MESSAGE,
        openedFromReceiptFallback: true,
      });
    },
    [onOpenManualInput]
  );

  const handleManualExpenseSaved = useCallback(
    (expense: ManualExpenseRecord) => {
      const openedFromFallback =
        manualExpenseModal.open && manualExpenseModal.openedFromReceiptFallback;
      manualExpenseOpenRef.current = false;
      setManualExpenseModal({ open: false });
      setLastSavedManualExpense(expense);

      const startedDeferredShare = flushDeferredShare();
      if (
        !startedDeferredShare &&
        (openedFromFallback || receiptState.status === 'manual_fallback')
      ) {
        resetReceiptFlow();
      }
    },
    [
      flushDeferredShare,
      manualExpenseModal,
      receiptState.status,
      resetReceiptFlow,
    ]
  );

  const handleManualExpenseCancel = useCallback(() => {
    const openedFromFallback =
      manualExpenseModal.open && manualExpenseModal.openedFromReceiptFallback;
    manualExpenseOpenRef.current = false;
    setManualExpenseModal({ open: false });

    const startedDeferredShare = flushDeferredShare();
    if (!startedDeferredShare && openedFromFallback) {
      resetReceiptFlow();
    }
  }, [flushDeferredShare, manualExpenseModal, resetReceiptFlow]);

  const handleDismissManualSaved = useCallback(() => {
    setLastSavedManualExpense(null);
  }, []);

  const isManualExpenseOpen =
    authStatus === 'signed_in' && !isSigningOut && manualExpenseModal.open;

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics ?? FALLBACK_METRICS}>
      {authStatus === 'hydrating' ? (
        <SafeAreaView style={styles.hydratingSafeArea}>
          <View style={styles.hydratingContainer} testID="auth-hydrating">
            <ActivityIndicator color={colors.accentPrimary} size="large" />
            <Text style={styles.hydratingTitle}>Strugo</Text>
          </View>
        </SafeAreaView>
      ) : authStatus === 'signed_in' ? (
        isManualExpenseOpen ? (
          <ManualExpenseScreen
            key={activeToken ?? 'signed-out'}
            apiUrl={apiUrl}
            authToken={activeToken}
            createExpense={createManualExpenseApi}
            createRequestId={createRequestId}
            fallbackBannerMessage={manualExpenseModal.fallbackBannerMessage}
            getTodayLocalDate={getTodayLocalDate}
            onCancel={handleManualExpenseCancel}
            onSaved={handleManualExpenseSaved}
            onSessionExpired={handleApiSessionExpired}
            requestTimeoutMs={requestTimeoutMs}
          />
        ) : (
          <HomeScreen
            envResult={envResult}
            isSigningOut={isSigningOut}
            lastSavedManualExpense={lastSavedManualExpense}
            onCancelDuplicate={(flowId) => {
              cancelDuplicate(flowId);
            }}
            onConfirmDuplicate={(flowId) => {
              void confirmDuplicate(flowId);
            }}
            onDismissManualSaved={handleDismissManualSaved}
            onDismissReceipt={resetReceiptFlow}
            onManualInputPress={handleOpenManualFromFallback}
            onOpenManualExpense={handleOpenManualExpense}
            onRetryReceipt={(flowId) => {
              void retry(flowId);
            }}
            onSignOut={handleSignOut}
            receiptState={receiptState}
          />
        )
      ) : (
        <LoginScreen
          authNotice={
            authBanner?.kind !== 'session_expired' ? signedOutShareNotice : null
          }
          banner={authBanner}
          envResult={envResult}
          isRetryingClearStorage={isRetryingClearStorage}
          isSigningIn={isSigningIn}
          onRetryClearStorage={handleRetryClearStorage}
          onSignInPress={handleSignInPress}
        />
      )}
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  hydratingSafeArea: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  hydratingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: layout.screenMargin,
    gap: spacing.md,
  },
  hydratingTitle: {
    ...typography.screenTitle,
    color: colors.textPrimary,
  },
});

export default function App() {
  return <StrugoApp />;
}
