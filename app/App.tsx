import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  StyleSheet,
  Text,
  View,
  type AppStateStatus,
} from 'react-native';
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
  type CreateManualExpensePayload,
  type ManualExpenseRecord,
} from './src/services/expenseApi';
import { type GoogleSignInResult } from './src/services/googleAuth';
import { type ImageTextExtractor } from './src/services/ocr';
import {
  derivePendingExpenseAccountKey,
  getDefaultPendingManualExpenseStorage,
  type PendingManualExpenseStorage,
} from './src/services/pendingManualExpenseStorage';
import {
  areSameLocalFileUri,
  cleanupOrphanedQueuedReceiptImages,
  deleteCachedReceiptImage,
  isolateCachedReceiptImage,
  type CachedReceiptCleanup,
  type CachedReceiptIsolator,
  type OrphanedQueuedReceiptCleanup,
  type ReceiptCacheStorage,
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
const QUEUED_RECEIPT_BUSY_NOTICE =
  'Satu struk sudah antre diproses. Bagikan ulang struk terbaru setelah form ini selesai.';
const QUEUED_RECEIPT_ERROR_NOTICE =
  'Gagal menerima struk baru. Struk sebelumnya tetap antre dan akan diproses setelah form selesai.';
const DEFAULT_PENDING_HYDRATION_ERROR_MESSAGE =
  'Gagal membaca catatan manual yang tersimpan di HP. Coba lagi untuk memastikan tidak ada data ganda.';
const DEFAULT_PENDING_HYDRATION_TIMEOUT_ERROR_MESSAGE =
  'Pemeriksaan catatan tertunda terlalu lama. Coba lagi untuk memastikan tidak ada data ganda.';
const DEFAULT_PENDING_STORAGE_LOAD_TIMEOUT_MS = 5_000;

type ManualExpenseModalState =
  | { readonly open: false }
  | {
      readonly open: true;
      readonly fallbackBannerMessage: string | null;
      readonly openedFromReceiptFallback: boolean;
      readonly initialPendingSubmission: CreateManualExpensePayload | null;
    };

type PendingStorageState =
  | { readonly status: 'loading' }
  | {
      readonly status: 'ready';
      readonly pending: CreateManualExpensePayload | null;
    }
  | { readonly status: 'error'; readonly message: string };

interface PendingHydrationSnapshot {
  readonly hydrationKey: string;
  readonly accountKey: string;
  readonly state:
    | {
        readonly status: 'ready';
        readonly pending: CreateManualExpensePayload | null;
      }
    | { readonly status: 'error'; readonly message: string };
}

type QueuedManualOpenIntent =
  | { readonly source: 'home' }
  | {
      readonly source: 'receipt_fallback';
      readonly fallbackBannerMessage: string;
    };

type DeferredShareEvent =
  | {
      readonly kind: 'image';
      readonly originalUri: string;
      readonly isolatedUriPromise: Promise<string>;
    }
  | { readonly kind: 'unsupported'; readonly message?: string };

export interface AppProps {
  readonly authToken?: string | null;
  readonly loadStoredSession?: () => Promise<AuthSession | null>;
  readonly saveStoredSession?: (session: AuthSession) => Promise<void>;
  readonly clearStoredSession?: () => Promise<boolean | void>;
  readonly pendingExpenseStorage?: PendingManualExpenseStorage;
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
  readonly isolateCachedImage?: CachedReceiptIsolator;
  readonly cleanupOrphanedQueuedImages?: OrphanedQueuedReceiptCleanup;
  readonly receiptCacheStorage?: ReceiptCacheStorage;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly pendingStorageLoadTimeoutMs?: number;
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
  pendingExpenseStorage,
  signInGoogleAccount,
  signOutGoogleAccount,
  loginApi,
  logoutApi,
  getNowMs,
  extractText,
  submitReceipt,
  createManualExpenseApi,
  cleanupCachedImage = deleteCachedReceiptImage,
  isolateCachedImage = isolateCachedReceiptImage,
  cleanupOrphanedQueuedImages,
  receiptCacheStorage,
  createRequestId,
  getTodayLocalDate,
  requestTimeoutMs,
  pendingStorageLoadTimeoutMs = DEFAULT_PENDING_STORAGE_LOAD_TIMEOUT_MS,
  googleSignOutWaitTimeoutMs,
  onSessionExpired,
  onOpenManualInput,
}: AppProps = {}) {
  const envResult = resolveEnv();
  const apiUrl = envResult.ok ? envResult.env.apiUrl : null;
  const googleWebClientId = envResult.ok
    ? envResult.env.googleWebClientId
    : undefined;

  const activePendingStorage = useMemo(
    () => pendingExpenseStorage ?? getDefaultPendingManualExpenseStorage(),
    [pendingExpenseStorage]
  );

  const [isPendingClearRetryNeeded, setIsPendingClearRetryNeeded] =
    useState(false);

  const mountedRef = useRef(true);
  const pendingClearRetryNeededRef = useRef(false);
  const inFlightPendingSaveCountRef = useRef(0);
  const pendingStorageWriteGenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setPendingClearRetryNeeded = useCallback((needed: boolean) => {
    pendingClearRetryNeededRef.current = needed;
    if (mountedRef.current) {
      setIsPendingClearRetryNeeded(needed);
    }
  }, []);

  useEffect(() => {
    pendingClearRetryNeededRef.current = false;
    inFlightPendingSaveCountRef.current = 0;
    pendingStorageWriteGenRef.current += 1;
    setIsPendingClearRetryNeeded(false);
  }, [activePendingStorage]);

  const trackedPendingStorage = useMemo<PendingManualExpenseStorage>(
    () => ({
      load: (accountKey, options) =>
        activePendingStorage.load(accountKey, options),
      save: async (accountKey, payload) => {
        const writeGen = ++pendingStorageWriteGenRef.current;
        inFlightPendingSaveCountRef.current += 1;
        try {
          await activePendingStorage.save(accountKey, payload);
          if (writeGen === pendingStorageWriteGenRef.current) {
            setPendingClearRetryNeeded(false);
          }
        } finally {
          inFlightPendingSaveCountRef.current = Math.max(
            0,
            inFlightPendingSaveCountRef.current - 1
          );
        }
      },
      clear: async () => {
        const writeGen = ++pendingStorageWriteGenRef.current;
        try {
          const cleared = await activePendingStorage.clear();
          if (writeGen === pendingStorageWriteGenRef.current) {
            setPendingClearRetryNeeded(cleared === false);
          }
          return cleared;
        } catch (error) {
          if (writeGen === pendingStorageWriteGenRef.current) {
            setPendingClearRetryNeeded(true);
          }
          throw error;
        }
      },
    }),
    [activePendingStorage, setPendingClearRetryNeeded]
  );

  const safeClearPendingStorage = useCallback(() => {
    try {
      void trackedPendingStorage.clear().catch(() => false);
    } catch {
      // Ignore synchronous storage clear failures.
    }
  }, [trackedPendingStorage]);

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
  const [pendingHydration, setPendingHydration] =
    useState<PendingHydrationSnapshot | null>(null);
  const [pendingLoadAttempt, setPendingLoadAttempt] = useState(0);
  const [lastSavedManualExpense, setLastSavedManualExpense] =
    useState<ManualExpenseRecord | null>(null);
  const [deferredShareNotice, setDeferredShareNotice] = useState<string | null>(
    null
  );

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
  const isolateCachedImageRef = useRef(isolateCachedImage);
  const manualExpenseOpenRef = useRef(false);
  const deferredShareRef = useRef<DeferredShareEvent | null>(null);
  const deferredShareGenRef = useRef(0);
  const currentLaunchReceiptUrisRef = useRef<Set<string>>(new Set());
  const hasRunStartupSweepRef = useRef(false);
  const pendingHydrationGenRef = useRef(0);
  const pendingHydrationAbortControllerRef = useRef<AbortController | null>(
    null
  );
  const queuedManualOpenIntentRef = useRef<QueuedManualOpenIntent | null>(null);
  const pendingStorageStateRef = useRef<PendingStorageState>({
    status: 'loading',
  });

  manualExpenseOpenRef.current = manualExpenseModal.open;

  useEffect(() => {
    cleanupCachedImageRef.current = cleanupCachedImage;
  }, [cleanupCachedImage]);

  useEffect(() => {
    isolateCachedImageRef.current = isolateCachedImage;
  }, [isolateCachedImage]);

  const discardDeferredShare = useCallback(() => {
    deferredShareGenRef.current += 1;
    const pending = deferredShareRef.current;
    deferredShareRef.current = null;
    setDeferredShareNotice(null);
    if (pending?.kind === 'image') {
      void pending.isolatedUriPromise.then((isolatedUri) => {
        void cleanupCachedImageRef.current(isolatedUri);
      });
    }
  }, []);

  const isCurrentLaunchReceiptUri = useCallback(
    async (candidateUri: string): Promise<boolean> => {
      for (const trackedUri of currentLaunchReceiptUrisRef.current) {
        if (areSameLocalFileUri(trackedUri, candidateUri)) {
          return true;
        }
      }

      const deferred = deferredShareRef.current;
      if (deferred?.kind === 'image') {
        if (areSameLocalFileUri(deferred.originalUri, candidateUri)) {
          return true;
        }
        const isolatedUri = await deferred.isolatedUriPromise;
        if (areSameLocalFileUri(isolatedUri, candidateUri)) {
          return true;
        }
      }

      return false;
    },
    []
  );

  // Sweep orphaned strugo-queued-* cache files left over from prior crashes once on mount,
  // without interfering with any receipt delivered on cold launch or queued during this launch.
  useEffect(() => {
    if (hasRunStartupSweepRef.current) {
      return;
    }
    hasRunStartupSweepRef.current = true;

    if (hasShareIntent) {
      const initialSharedImage = extractSharedImage(shareIntent);
      if (initialSharedImage) {
        currentLaunchReceiptUrisRef.current.add(initialSharedImage.uri);
      }
      for (const fileUri of extractAllSharedFileUris(shareIntent)) {
        currentLaunchReceiptUrisRef.current.add(fileUri);
      }
    }

    if (cleanupOrphanedQueuedImages) {
      void cleanupOrphanedQueuedImages();
    } else {
      void cleanupOrphanedQueuedReceiptImages(receiptCacheStorage, {
        shouldSkipUri: isCurrentLaunchReceiptUri,
      });
    }
  }, [
    cleanupOrphanedQueuedImages,
    hasShareIntent,
    isCurrentLaunchReceiptUri,
    receiptCacheStorage,
    shareIntent,
  ]);

  useEffect(() => {
    return () => {
      discardDeferredShare();
    };
  }, [discardDeferredShare]);

  // If a prior pending-storage clear failed (e.g. transient Keystore error right
  // after 201), subscribe to AppState only while a retry is needed so an
  // already-saved expense cannot resurface after a later restart.
  useEffect(() => {
    if (!isPendingClearRetryNeeded) {
      return;
    }

    const subscription = AppState.addEventListener(
      'change',
      (nextAppState: AppStateStatus) => {
        if (nextAppState !== 'active' && nextAppState !== 'background') {
          return;
        }

        if (
          !pendingClearRetryNeededRef.current ||
          inFlightPendingSaveCountRef.current > 0
        ) {
          return;
        }

        const currentState = pendingStorageStateRef.current;
        if (currentState.status === 'ready' && currentState.pending !== null) {
          return;
        }

        safeClearPendingStorage();
      }
    );

    return () => {
      subscription.remove();
    };
  }, [isPendingClearRetryNeeded, safeClearPendingStorage]);

  const activeToken = authSession?.token ?? null;
  const currentHydrationKey =
    authStatus === 'signed_in' && !isSigningOut && activeToken
      ? `${activeToken}:${pendingLoadAttempt}`
      : null;

  const isCurrentHydrationReady =
    currentHydrationKey !== null &&
    pendingHydration !== null &&
    pendingHydration.hydrationKey === currentHydrationKey;

  const pendingStorageState: PendingStorageState = isCurrentHydrationReady
    ? pendingHydration.state
    : { status: 'loading' };

  pendingStorageStateRef.current = pendingStorageState;

  const activeAccountKey = isCurrentHydrationReady
    ? pendingHydration.accountKey
    : null;

  const pendingManualExpense =
    pendingStorageState.status === 'ready' ? pendingStorageState.pending : null;

  const pendingStorageError =
    pendingStorageState.status === 'error' ? pendingStorageState.message : null;

  const handleApiSessionExpired = useCallback(
    (message: string, rejectedToken: string) => {
      const didExpireActiveSession = handleSessionExpired(rejectedToken);
      if (didExpireActiveSession) {
        pendingHydrationAbortControllerRef.current?.abort();
        pendingHydrationAbortControllerRef.current = null;
        pendingHydrationGenRef.current += 1;
        queuedManualOpenIntentRef.current = null;
        pendingStorageStateRef.current = { status: 'loading' };
        manualExpenseOpenRef.current = false;
        setManualExpenseModal({ open: false });
        setPendingHydration(null);
        setLastSavedManualExpense(null);
        safeClearPendingStorage();
        discardDeferredShare();
        onSessionExpired?.(message, rejectedToken);
      }
    },
    [
      discardDeferredShare,
      handleSessionExpired,
      onSessionExpired,
      safeClearPendingStorage,
    ]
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
    authToken: activeToken,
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
    setDeferredShareNotice(null);
    if (!pending) {
      return false;
    }

    if (pending.kind === 'image') {
      const gen = deferredShareGenRef.current;
      void pending.isolatedUriPromise.then((isolatedUri) => {
        if (gen !== deferredShareGenRef.current) {
          void cleanupCachedImageRef.current(isolatedUri);
          return;
        }
        void processSharedImage(isolatedUri);
      });
    } else {
      reportUnsupportedShare(pending.message);
    }
    return true;
  }, [processSharedImage, reportUnsupportedShare]);

  const openManualFormFromResolvedPending = useCallback(
    (
      resolvedPending: CreateManualExpensePayload | null,
      intent: QueuedManualOpenIntent
    ) => {
      manualExpenseOpenRef.current = true;
      setDeferredShareNotice(null);
      const isResumingPending = resolvedPending !== null;
      const isEnteringFailedReceipt =
        !isResumingPending && intent.source === 'receipt_fallback';

      setManualExpenseModal({
        open: true,
        fallbackBannerMessage: isEnteringFailedReceipt
          ? intent.fallbackBannerMessage
          : null,
        openedFromReceiptFallback: isEnteringFailedReceipt,
        initialPendingSubmission: resolvedPending,
      });
    },
    []
  );

  const prevAuthStatusRef = useRef(authStatus);
  const prevActiveTokenRef = useRef(activeToken);

  // Clear any stale share notice, receipt state, open manual expense form,
  // queued open intent, persisted pending manual expense, or deferred shared
  // receipt on login, logout, or account switch transitions.
  useEffect(() => {
    const previousToken = prevActiveTokenRef.current;
    const statusChanged = prevAuthStatusRef.current !== authStatus;
    const tokenChanged = previousToken !== activeToken;
    const switchedAwayFromAccount = previousToken !== null && tokenChanged;
    prevAuthStatusRef.current = authStatus;
    prevActiveTokenRef.current = activeToken;

    if (isSigningOut || authStatus !== 'signed_in' || switchedAwayFromAccount) {
      pendingHydrationAbortControllerRef.current?.abort();
      pendingHydrationAbortControllerRef.current = null;
      pendingHydrationGenRef.current += 1;
      queuedManualOpenIntentRef.current = null;
      pendingStorageStateRef.current = { status: 'loading' };
      manualExpenseOpenRef.current = false;
      setManualExpenseModal({ open: false });
      setPendingHydration(null);
      setLastSavedManualExpense(null);
      discardDeferredShare();
      if (isSigningOut || switchedAwayFromAccount) {
        safeClearPendingStorage();
      }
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
    safeClearPendingStorage,
  ]);

  // Hydrate any persisted pending manual expense for the currently signed-in account.
  useEffect(() => {
    if (
      authStatus !== 'signed_in' ||
      isSigningOut ||
      !activeToken ||
      !currentHydrationKey
    ) {
      return;
    }

    const gen = pendingHydrationGenRef.current + 1;
    pendingHydrationGenRef.current = gen;
    pendingStorageStateRef.current = { status: 'loading' };
    pendingHydrationAbortControllerRef.current?.abort();
    const controller = new AbortController();
    pendingHydrationAbortControllerRef.current = controller;

    const resolvedTimeoutMs =
      Number.isFinite(pendingStorageLoadTimeoutMs) &&
      pendingStorageLoadTimeoutMs > 0
        ? pendingStorageLoadTimeoutMs
        : DEFAULT_PENDING_STORAGE_LOAD_TIMEOUT_MS;

    let cancelled = false;
    const timeoutId = setTimeout(() => {
      if (cancelled || gen !== pendingHydrationGenRef.current) {
        return;
      }

      controller.abort();
      pendingHydrationGenRef.current += 1;
      queuedManualOpenIntentRef.current = null;
      const timeoutErrorState: PendingStorageState = {
        status: 'error',
        message: DEFAULT_PENDING_HYDRATION_TIMEOUT_ERROR_MESSAGE,
      };
      pendingStorageStateRef.current = timeoutErrorState;
      setPendingHydration({
        hydrationKey: currentHydrationKey,
        accountKey: '',
        state: timeoutErrorState,
      });
    }, resolvedTimeoutMs);

    void (async () => {
      try {
        const derivedAccountKey =
          await derivePendingExpenseAccountKey(activeToken);
        if (
          cancelled ||
          controller.signal.aborted ||
          gen !== pendingHydrationGenRef.current
        ) {
          return;
        }

        const result = await trackedPendingStorage.load(derivedAccountKey, {
          signal: controller.signal,
        });
        if (
          cancelled ||
          controller.signal.aborted ||
          gen !== pendingHydrationGenRef.current
        ) {
          return;
        }

        clearTimeout(timeoutId);

        if (result.ok) {
          const readyState: PendingStorageState = {
            status: 'ready',
            pending: result.payload,
          };
          pendingStorageStateRef.current = readyState;
          setPendingHydration({
            hydrationKey: currentHydrationKey,
            accountKey: derivedAccountKey,
            state: readyState,
          });

          const queuedIntent = queuedManualOpenIntentRef.current;
          queuedManualOpenIntentRef.current = null;
          if (queuedIntent) {
            openManualFormFromResolvedPending(result.payload, queuedIntent);
          }
        } else {
          const errorState: PendingStorageState = {
            status: 'error',
            message: result.message,
          };
          pendingStorageStateRef.current = errorState;
          queuedManualOpenIntentRef.current = null;
          setPendingHydration({
            hydrationKey: currentHydrationKey,
            accountKey: derivedAccountKey,
            state: errorState,
          });
        }
      } catch {
        if (cancelled || gen !== pendingHydrationGenRef.current) {
          return;
        }
        clearTimeout(timeoutId);
        const errorState: PendingStorageState = {
          status: 'error',
          message: DEFAULT_PENDING_HYDRATION_ERROR_MESSAGE,
        };
        pendingStorageStateRef.current = errorState;
        queuedManualOpenIntentRef.current = null;
        setPendingHydration({
          hydrationKey: currentHydrationKey,
          accountKey: '',
          state: errorState,
        });
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (pendingHydrationAbortControllerRef.current === controller) {
        pendingHydrationAbortControllerRef.current = null;
      }
      clearTimeout(timeoutId);
    };
  }, [
    activeToken,
    authStatus,
    currentHydrationKey,
    isSigningOut,
    openManualFormFromResolvedPending,
    pendingStorageLoadTimeoutMs,
    trackedPendingStorage,
  ]);

  useEffect(() => {
    if (!hasShareIntent) {
      lastHandledShareFingerprintRef.current = null;
      return;
    }

    if (authStatus === 'hydrating') {
      const pendingSharedImage = extractSharedImage(shareIntent);
      if (pendingSharedImage) {
        currentLaunchReceiptUrisRef.current.add(pendingSharedImage.uri);
      }
      for (const fileUri of extractAllSharedFileUris(shareIntent)) {
        currentLaunchReceiptUrisRef.current.add(fileUri);
      }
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
      // Keep the first queued receipt intact at its isolated cache path when a
      // second share arrives; clean up the second share only after isolation completes
      // and never delete the first receipt's isolated path.
      if (deferredShareRef.current?.kind === 'image') {
        const firstQueued = deferredShareRef.current;
        const secondShareUris = [...allSharedFileUris];
        void firstQueued.isolatedUriPromise.then((isolatedUri) => {
          for (const fileUri of secondShareUris) {
            if (fileUri !== isolatedUri) {
              void cleanupCachedImageRef.current(fileUri);
            }
          }
        });
        setDeferredShareNotice(QUEUED_RECEIPT_BUSY_NOTICE);
        return;
      }

      if (sharedImage) {
        for (const fileUri of allSharedFileUris) {
          if (fileUri !== sharedImage.uri) {
            void cleanupCachedImageRef.current(fileUri);
          }
        }
        currentLaunchReceiptUrisRef.current.add(sharedImage.uri);
        const isolatedUriPromise = isolateCachedImageRef
          .current(sharedImage.uri)
          .catch(() => sharedImage.uri)
          .then((isolatedUri) => {
            currentLaunchReceiptUrisRef.current.add(isolatedUri);
            return isolatedUri;
          });
        deferredShareRef.current = {
          kind: 'image',
          originalUri: sharedImage.uri,
          isolatedUriPromise,
        };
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
      currentLaunchReceiptUrisRef.current.add(sharedImage.uri);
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
      // Do not overwrite or discard an already-queued receipt when a new share fails.
      if (deferredShareRef.current?.kind === 'image') {
        setDeferredShareNotice(QUEUED_RECEIPT_ERROR_NOTICE);
        return;
      }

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
    pendingHydrationAbortControllerRef.current?.abort();
    pendingHydrationAbortControllerRef.current = null;
    pendingHydrationGenRef.current += 1;
    queuedManualOpenIntentRef.current = null;
    pendingStorageStateRef.current = { status: 'loading' };
    setSignedOutShareNotice(null);
    manualExpenseOpenRef.current = false;
    setManualExpenseModal({ open: false });
    setPendingHydration(null);
    setLastSavedManualExpense(null);
    safeClearPendingStorage();
    discardDeferredShare();
    resetReceiptFlow();
    void signOut();
  }, [
    discardDeferredShare,
    resetReceiptFlow,
    safeClearPendingStorage,
    signOut,
  ]);

  const handleRetryClearStorage = useCallback(() => {
    void retryClearStoredSession();
  }, [retryClearStoredSession]);

  const handleRetryLoadPendingManualExpense = useCallback(() => {
    pendingHydrationAbortControllerRef.current?.abort();
    pendingHydrationAbortControllerRef.current = null;
    pendingStorageStateRef.current = { status: 'loading' };
    setPendingLoadAttempt((prev) => prev + 1);
  }, []);

  const handlePendingSubmissionChange = useCallback(
    (nextPending: CreateManualExpensePayload | null) => {
      pendingStorageStateRef.current = {
        status: 'ready',
        pending: nextPending,
      };
      setPendingHydration((prev) => {
        if (!prev || prev.hydrationKey !== currentHydrationKey) {
          return prev;
        }
        return {
          ...prev,
          state: { status: 'ready', pending: nextPending },
        };
      });
    },
    [currentHydrationKey]
  );

  const handleOpenManualExpense = useCallback(() => {
    const currentState = pendingStorageStateRef.current;
    if (currentState.status === 'loading') {
      queuedManualOpenIntentRef.current = { source: 'home' };
      return;
    }

    if (currentState.status === 'error') {
      return;
    }

    openManualFormFromResolvedPending(currentState.pending, {
      source: 'home',
    });
  }, [openManualFormFromResolvedPending]);

  const handleOpenManualFromFallback = useCallback(
    (_reason: ManualFallbackReason, message?: string): boolean => {
      const bannerMessage =
        message?.trim() || DEFAULT_FALLBACK_BANNER_MESSAGE;
      const currentState = pendingStorageStateRef.current;

      if (currentState.status === 'loading') {
        queuedManualOpenIntentRef.current = {
          source: 'receipt_fallback',
          fallbackBannerMessage: bannerMessage,
        };
        return false;
      }

      if (currentState.status === 'error') {
        return false;
      }

      openManualFormFromResolvedPending(currentState.pending, {
        source: 'receipt_fallback',
        fallbackBannerMessage: bannerMessage,
      });
      return true;
    },
    [openManualFormFromResolvedPending]
  );

  const handleDismissReceipt = useCallback(() => {
    queuedManualOpenIntentRef.current = null;
    resetReceiptFlow();
  }, [resetReceiptFlow]);

  const handleManualExpenseSaved = useCallback(
    (expense: ManualExpenseRecord) => {
      const openedFromFallback =
        manualExpenseModal.open && manualExpenseModal.openedFromReceiptFallback;
      manualExpenseOpenRef.current = false;
      setManualExpenseModal({ open: false });
      handlePendingSubmissionChange(null);
      setLastSavedManualExpense(expense);

      const startedDeferredShare = flushDeferredShare();
      if (!startedDeferredShare && openedFromFallback) {
        resetReceiptFlow();
      }
    },
    [
      flushDeferredShare,
      handlePendingSubmissionChange,
      manualExpenseModal,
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
            accountKey={activeAccountKey}
            apiUrl={apiUrl}
            authToken={activeToken}
            createExpense={createManualExpenseApi}
            createRequestId={createRequestId}
            deferredShareNotice={deferredShareNotice}
            fallbackBannerMessage={manualExpenseModal.fallbackBannerMessage}
            getTodayLocalDate={getTodayLocalDate}
            initialPendingSubmission={
              manualExpenseModal.initialPendingSubmission
            }
            onCancel={handleManualExpenseCancel}
            onPendingSubmissionChange={handlePendingSubmissionChange}
            onSaved={handleManualExpenseSaved}
            onSessionExpired={handleApiSessionExpired}
            pendingExpenseStorage={trackedPendingStorage}
            requestTimeoutMs={requestTimeoutMs}
          />
        ) : (
          <HomeScreen
            envResult={envResult}
            isPendingStorageLoading={pendingStorageState.status === 'loading'}
            isSigningOut={isSigningOut}
            lastSavedManualExpense={lastSavedManualExpense}
            onCancelDuplicate={(flowId) => {
              cancelDuplicate(flowId);
            }}
            onConfirmDuplicate={(flowId) => {
              void confirmDuplicate(flowId);
            }}
            onDismissManualSaved={handleDismissManualSaved}
            onDismissReceipt={handleDismissReceipt}
            onManualInputPress={handleOpenManualFromFallback}
            onOpenManualExpense={handleOpenManualExpense}
            onResumePendingManualExpense={handleOpenManualExpense}
            onRetryLoadPendingManualExpense={
              handleRetryLoadPendingManualExpense
            }
            onRetryReceipt={(flowId) => {
              void retry(flowId);
            }}
            onSignOut={handleSignOut}
            pendingManualExpense={pendingManualExpense}
            pendingStorageError={pendingStorageError}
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
