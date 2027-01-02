import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  loginWithGoogle,
  logoutSession,
} from '../services/authApi';
import {
  signInWithGoogleAccount as defaultSignInWithGoogleAccount,
  signOutGoogleAccount as defaultSignOutGoogleAccount,
  type GoogleSignInResult,
} from '../services/googleAuth';
import {
  clearSession as defaultClearSession,
  isSessionExpired,
  loadSession as defaultLoadSession,
  saveSession as defaultSaveSession,
  type AuthSession,
} from '../services/sessionStorage';

export const SESSION_EXPIRED_BANNER_MESSAGE =
  'Sesi berakhir. Masuk lagi untuk melanjutkan.';
export const LOGOUT_CLEAR_STORAGE_WARNING_MESSAGE =
  'Sesi di HP ini belum berhasil dihapus. Ketuk Coba lagi agar akun tidak tetap masuk di perangkat ini.';
export const DEFAULT_GOOGLE_SIGN_OUT_WAIT_TIMEOUT_MS = 5_000;
export const AUTH_STORAGE_TIMEOUT_MS = DEFAULT_GOOGLE_SIGN_OUT_WAIT_TIMEOUT_MS;

const MISSING_API_URL_MESSAGE =
  'Alamat server belum diatur. Lengkapi EXPO_PUBLIC_API_URL di berkas app/.env terlebih dahulu.';
export const SAVE_SESSION_ERROR_MESSAGE =
  'Gagal menyimpan sesi di penyimpanan aman perangkat. Coba masuk lagi.';
const STORAGE_TIMEOUT_SYMBOL = Symbol('auth-storage-timeout');

export type AuthStatus = 'hydrating' | 'signed_out' | 'signed_in';

export type AuthBanner =
  | {
      readonly kind: 'error';
      readonly message: string;
    }
  | {
      readonly kind: 'session_expired';
      readonly message: string;
    }
  | {
      readonly kind: 'clear_storage_failed';
      readonly message: string;
    };

export interface UseAuthSessionOptions {
  readonly apiUrl: string | null;
  readonly googleWebClientId?: string;
  readonly initialSession?: AuthSession | null;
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
  readonly requestTimeoutMs?: number;
  readonly googleSignOutWaitTimeoutMs?: number;
}

export interface AuthSessionController {
  readonly status: AuthStatus;
  readonly session: AuthSession | null;
  readonly isSigningIn: boolean;
  readonly isSigningOut: boolean;
  readonly isRetryingClearStorage: boolean;
  readonly banner: AuthBanner | null;
  readonly signInWithGoogle: () => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly retryClearStoredSession: () => Promise<boolean>;
  readonly handleSessionExpired: (rejectedToken: string) => boolean;
}

async function waitForPromiseWithTimeout(
  promise: Promise<unknown>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    return;
  }

  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_GOOGLE_SIGN_OUT_WAIT_TIMEOUT_MS;

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;

  const waitBreaker = new Promise<void>((resolve) => {
    timeoutId = setTimeout(resolve, effectiveTimeoutMs);
    if (signal) {
      onAbort = () => resolve();
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    await Promise.race([promise.catch(() => undefined), waitBreaker]);
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

async function waitForStorageWithTimeout<T>(
  promise: Promise<T>,
  fallback: T,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    void promise.catch(() => undefined);
    return fallback;
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;

  const timeout = new Promise<T>((resolve) => {
    timeoutId = setTimeout(
      () => resolve(fallback),
      AUTH_STORAGE_TIMEOUT_MS
    );
    if (signal) {
      onAbort = () => resolve(fallback);
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

function resolveInitialState(
  initialSession: AuthSession | null | undefined,
  getNowMs: () => number
): { readonly status: AuthStatus; readonly session: AuthSession | null } {
  if (initialSession === undefined) {
    return { status: 'hydrating', session: null };
  }

  if (
    initialSession !== null &&
    !isSessionExpired(initialSession, getNowMs())
  ) {
    return { status: 'signed_in', session: initialSession };
  }

  return { status: 'signed_out', session: null };
}

export function useAuthSession({
  apiUrl,
  googleWebClientId,
  initialSession,
  loadStoredSession = defaultLoadSession,
  saveStoredSession = defaultSaveSession,
  clearStoredSession = defaultClearSession,
  signInGoogleAccount = defaultSignInWithGoogleAccount,
  signOutGoogleAccount = defaultSignOutGoogleAccount,
  loginApi = loginWithGoogle,
  logoutApi = logoutSession,
  getNowMs = Date.now,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  googleSignOutWaitTimeoutMs = DEFAULT_GOOGLE_SIGN_OUT_WAIT_TIMEOUT_MS,
}: UseAuthSessionOptions): AuthSessionController {
  const initialState = resolveInitialState(initialSession, getNowMs);

  const [status, setStatus] = useState<AuthStatus>(initialState.status);
  const [session, setSession] = useState<AuthSession | null>(
    initialState.session
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isRetryingClearStorage, setIsRetryingClearStorage] = useState(false);
  const [banner, setBanner] = useState<AuthBanner | null>(null);

  const sessionRef = useRef<AuthSession | null>(initialState.session);
  const signingInRef = useRef(false);
  const signingOutRef = useRef(false);
  const clearingSessionRef = useRef(false);
  const retryingClearStorageRef = useRef(false);
  const actionRevisionRef = useRef(0);
  const loginAbortControllerRef = useRef<AbortController | null>(null);
  const hydrationAbortControllerRef = useRef<AbortController | null>(null);
  const storageQueueRef = useRef<Promise<void>>(Promise.resolve());
  const googleSignOutPromiseRef = useRef<Promise<void> | null>(null);
  const hasHydratedRef = useRef(initialSession !== undefined);
  const prevInitialSessionRef = useRef<AuthSession | null | undefined>(
    initialSession
  );
  const mountedRef = useRef(true);

  const abortInFlightLogin = useCallback(() => {
    const controller = loginAbortControllerRef.current;
    if (controller) {
      loginAbortControllerRef.current = null;
      controller.abort();
    }
  }, []);

  const enqueueStorageOp = useCallback(
    <T,>(op: () => Promise<T>): Promise<T> => {
      const run = storageQueueRef.current.then(op, op);
      storageQueueRef.current = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
    []
  );

  const enqueueSaveStoredSession = useCallback(
    (nextSession: AuthSession): Promise<void> =>
      enqueueStorageOp(async () => {
        const result = await waitForStorageWithTimeout<
          void | typeof STORAGE_TIMEOUT_SYMBOL
        >(saveStoredSession(nextSession), STORAGE_TIMEOUT_SYMBOL);
        if (result === STORAGE_TIMEOUT_SYMBOL) {
          throw new Error('Timed out saving auth session to storage');
        }
      }),
    [enqueueStorageOp, saveStoredSession]
  );

  const safeClearStoredSession = useCallback(
    async (signal?: AbortSignal): Promise<boolean> =>
      enqueueStorageOp(async () => {
        let clearPromise: Promise<boolean>;
        try {
          clearPromise = Promise.resolve(clearStoredSession()).then(
            (result) => result !== false,
            () => false
          );
        } catch {
          // Never block local sign-out or session cleanup if storage throws.
          return false;
        }
        return waitForStorageWithTimeout(clearPromise, false, signal);
      }),
    [clearStoredSession, enqueueStorageOp]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      actionRevisionRef.current += 1;
      abortInFlightLogin();
      const hydrationController = hydrationAbortControllerRef.current;
      if (hydrationController) {
        hydrationAbortControllerRef.current = null;
        hydrationController.abort();
      }
    };
  }, [abortInFlightLogin]);

  // Keep controlled/injected initialSession in sync when callers switch accounts in tests.
  useEffect(() => {
    if (initialSession === undefined) {
      return;
    }

    const prev = prevInitialSessionRef.current;
    if (
      prev?.token === initialSession?.token &&
      prev?.expires_at === initialSession?.expires_at
    ) {
      return;
    }

    prevInitialSessionRef.current = initialSession;
    actionRevisionRef.current += 1;
    abortInFlightLogin();
    signingInRef.current = false;
    signingOutRef.current = false;
    clearingSessionRef.current = false;
    retryingClearStorageRef.current = false;

    const nextState = resolveInitialState(initialSession, getNowMs);
    sessionRef.current = nextState.session;
    setSession(nextState.session);
    setStatus(nextState.status);
    setIsSigningIn(false);
    setIsSigningOut(false);
    setIsRetryingClearStorage(false);
    setBanner(null);
  }, [abortInFlightLogin, getNowMs, initialSession]);

  useEffect(() => {
    if (hasHydratedRef.current) {
      return;
    }
    hasHydratedRef.current = true;

    const currentRevision = actionRevisionRef.current;
    const hydrationController = new AbortController();
    hydrationAbortControllerRef.current = hydrationController;

    const hydrate = async () => {
      try {
        let stored: AuthSession | null = null;
        try {
          stored = await waitForStorageWithTimeout(
            loadStoredSession(),
            null,
            hydrationController.signal
          );
        } catch {
          stored = null;
        }

        if (
          !mountedRef.current ||
          actionRevisionRef.current !== currentRevision
        ) {
          return;
        }

        if (!stored) {
          sessionRef.current = null;
          setSession(null);
          setStatus('signed_out');
          return;
        }

        if (isSessionExpired(stored, getNowMs())) {
          await safeClearStoredSession(hydrationController.signal);
          if (
            !mountedRef.current ||
            actionRevisionRef.current !== currentRevision
          ) {
            return;
          }
          sessionRef.current = null;
          setSession(null);
          setBanner(null);
          setStatus('signed_out');
          return;
        }

        sessionRef.current = stored;
        setSession(stored);
        setBanner(null);
        setStatus('signed_in');
      } finally {
        if (hydrationAbortControllerRef.current === hydrationController) {
          hydrationAbortControllerRef.current = null;
        }
      }
    };

    void hydrate();
  }, [getNowMs, loadStoredSession, safeClearStoredSession]);

  const handleSessionExpired = useCallback(
    (rejectedToken: string): boolean => {
      const trimmedRejectedToken = rejectedToken.trim();
      const activeToken = sessionRef.current?.token ?? null;

      // Ignore stale 401 callbacks from an earlier account or while local sign-out is running.
      if (
        clearingSessionRef.current ||
        trimmedRejectedToken.length === 0 ||
        activeToken === null ||
        activeToken !== trimmedRejectedToken
      ) {
        return false;
      }

      actionRevisionRef.current += 1;
      abortInFlightLogin();
      sessionRef.current = null;
      signingInRef.current = false;
      signingOutRef.current = false;
      clearingSessionRef.current = false;

      void safeClearStoredSession();

      if (mountedRef.current) {
        setSession(null);
        setIsSigningIn(false);
        setIsSigningOut(false);
        setStatus('signed_out');
        setBanner({
          kind: 'session_expired',
          message: SESSION_EXPIRED_BANNER_MESSAGE,
        });
      }

      return true;
    },
    [abortInFlightLogin, safeClearStoredSession]
  );

  // Re-check local session expiry whenever the app returns to the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextAppState: AppStateStatus) => {
        if (nextAppState !== 'active') {
          return;
        }

        const activeSession = sessionRef.current;
        if (!activeSession || clearingSessionRef.current) {
          return;
        }

        if (isSessionExpired(activeSession, getNowMs())) {
          handleSessionExpired(activeSession.token);
        }
      }
    );

    return () => {
      subscription.remove();
    };
  }, [getNowMs, handleSessionExpired]);

  const signInWithGoogle = useCallback(async () => {
    if (signingInRef.current || clearingSessionRef.current) {
      return;
    }

    const normalizedApiUrl = apiUrl?.trim() ?? '';
    if (!normalizedApiUrl) {
      setBanner({
        kind: 'error',
        message: MISSING_API_URL_MESSAGE,
      });
      return;
    }

    signingInRef.current = true;
    signingOutRef.current = false;
    const actionRevision = actionRevisionRef.current + 1;
    actionRevisionRef.current = actionRevision;

    abortInFlightLogin();
    const loginController = new AbortController();
    loginAbortControllerRef.current = loginController;

    setIsSigningOut(false);
    setIsSigningIn(true);
    setBanner(null);

    try {
      const pendingGoogleSignOut = googleSignOutPromiseRef.current;
      if (pendingGoogleSignOut) {
        await waitForPromiseWithTimeout(
          pendingGoogleSignOut,
          googleSignOutWaitTimeoutMs,
          loginController.signal
        );
      }

      if (!mountedRef.current || actionRevisionRef.current !== actionRevision) {
        return;
      }

      const googleResult = await signInGoogleAccount({
        webClientId: googleWebClientId,
      });

      if (!mountedRef.current || actionRevisionRef.current !== actionRevision) {
        return;
      }

      if (googleResult.kind === 'cancelled') {
        return;
      }

      if (
        googleResult.kind === 'unavailable' ||
        googleResult.kind === 'error'
      ) {
        setBanner({
          kind: 'error',
          message: googleResult.message,
        });
        return;
      }

      const apiResult = await loginApi({
        apiUrl: normalizedApiUrl,
        idToken: googleResult.idToken,
        timeoutMs: requestTimeoutMs,
        signal: loginController.signal,
        getNowMs,
      });

      if (!mountedRef.current || actionRevisionRef.current !== actionRevision) {
        return;
      }

      if (apiResult.kind === 'aborted') {
        return;
      }

      if (apiResult.kind !== 'success') {
        setBanner({
          kind: 'error',
          message: apiResult.message,
        });
        return;
      }

      try {
        await enqueueSaveStoredSession(apiResult.session);
      } catch {
        if (
          mountedRef.current &&
          actionRevisionRef.current === actionRevision
        ) {
          setBanner({
            kind: 'error',
            message: SAVE_SESSION_ERROR_MESSAGE,
          });
        }
        return;
      }

      if (!mountedRef.current || actionRevisionRef.current !== actionRevision) {
        // Prevent a cancelled or superseded login from leaving an orphaned session in SecureStore.
        if (!mountedRef.current || sessionRef.current === null) {
          void safeClearStoredSession();
        } else {
          void enqueueSaveStoredSession(sessionRef.current).catch(
            () => undefined
          );
        }
        return;
      }

      sessionRef.current = apiResult.session;
      setSession(apiResult.session);
      setBanner(null);
      setStatus('signed_in');
    } finally {
      if (loginAbortControllerRef.current === loginController) {
        loginAbortControllerRef.current = null;
      }
      if (actionRevisionRef.current === actionRevision) {
        signingInRef.current = false;
        if (mountedRef.current) {
          setIsSigningIn(false);
        }
      }
    }
  }, [
    abortInFlightLogin,
    apiUrl,
    enqueueSaveStoredSession,
    getNowMs,
    googleSignOutWaitTimeoutMs,
    googleWebClientId,
    loginApi,
    requestTimeoutMs,
    safeClearStoredSession,
    signInGoogleAccount,
  ]);

  const signOut = useCallback(async () => {
    if (signingOutRef.current) {
      return;
    }

    signingOutRef.current = true;
    clearingSessionRef.current = true;
    const actionRevision = actionRevisionRef.current + 1;
    actionRevisionRef.current = actionRevision;

    abortInFlightLogin();
    signingInRef.current = false;

    const activeToken = sessionRef.current?.token ?? null;
    const normalizedApiUrl = apiUrl?.trim() ?? '';

    if (mountedRef.current) {
      setIsSigningIn(false);
      setIsSigningOut(true);
    }

    try {
      // Wipe local storage FIRST so force-closing the app during a slow server
      // logout can never log the user back in on reopen.
      const didClearLocalStorage = await safeClearStoredSession();

      if (!mountedRef.current || actionRevisionRef.current !== actionRevision) {
        return;
      }

      clearingSessionRef.current = false;
      signingOutRef.current = false;
      sessionRef.current = null;
      setSession(null);
      setBanner(
        didClearLocalStorage
          ? null
          : {
              kind: 'clear_storage_failed',
              message: LOGOUT_CLEAR_STORAGE_WARNING_MESSAGE,
            }
      );
      setIsSigningOut(false);
      setStatus('signed_out');

      // Notify the server and native Google SDK in parallel after local logout is complete.
      const remoteTasks: Promise<unknown>[] = [];

      if (activeToken && normalizedApiUrl) {
        remoteTasks.push(
          logoutApi({
            apiUrl: normalizedApiUrl,
            token: activeToken,
            timeoutMs: requestTimeoutMs,
          }).catch(() => undefined)
        );
      }

      const previousGoogleSignOut = googleSignOutPromiseRef.current;
      const googleSignOutTask = Promise.resolve(previousGoogleSignOut)
        .catch(() => undefined)
        .then(() =>
          signOutGoogleAccount({
            webClientId: googleWebClientId,
          })
        )
        .catch(() => undefined)
        .finally(() => {
          if (googleSignOutPromiseRef.current === googleSignOutTask) {
            googleSignOutPromiseRef.current = null;
          }
        });
      googleSignOutPromiseRef.current = googleSignOutTask;
      remoteTasks.push(googleSignOutTask);

      await Promise.all(remoteTasks);
    } finally {
      if (actionRevisionRef.current === actionRevision) {
        clearingSessionRef.current = false;
        signingOutRef.current = false;
        if (mountedRef.current) {
          setIsSigningOut(false);
        }
      }
    }
  }, [
    abortInFlightLogin,
    apiUrl,
    googleWebClientId,
    logoutApi,
    requestTimeoutMs,
    safeClearStoredSession,
    signOutGoogleAccount,
  ]);

  const retryClearStoredSession = useCallback(async (): Promise<boolean> => {
    if (
      retryingClearStorageRef.current ||
      signingInRef.current ||
      clearingSessionRef.current
    ) {
      return false;
    }

    retryingClearStorageRef.current = true;
    const actionRevision = actionRevisionRef.current;

    if (mountedRef.current) {
      setIsRetryingClearStorage(true);
    }

    try {
      const cleared = await safeClearStoredSession();
      if (
        cleared &&
        mountedRef.current &&
        actionRevisionRef.current === actionRevision
      ) {
        setBanner((prev) =>
          prev?.kind === 'clear_storage_failed' ? null : prev
        );
      }
      return cleared;
    } finally {
      retryingClearStorageRef.current = false;
      if (mountedRef.current) {
        setIsRetryingClearStorage(false);
      }
    }
  }, [safeClearStoredSession]);

  return {
    status,
    session,
    isSigningIn,
    isSigningOut,
    isRetryingClearStorage,
    banner,
    signInWithGoogle,
    signOut,
    retryClearStoredSession,
    handleSessionExpired,
  };
}
