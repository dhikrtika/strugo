import { useCallback, useEffect, useRef, useState } from 'react';

import { loginWithGoogle, logoutSession } from '../services/authApi';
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

const MISSING_API_URL_MESSAGE =
  'Alamat server belum diatur. Lengkapi EXPO_PUBLIC_API_URL di berkas app/.env terlebih dahulu.';
const SAVE_SESSION_ERROR_MESSAGE =
  'Gagal menyimpan sesi di penyimpanan aman perangkat. Coba masuk lagi.';

export type AuthStatus = 'hydrating' | 'signed_out' | 'signed_in';

export type AuthBanner =
  | {
      readonly kind: 'error';
      readonly pesan: string;
    }
  | {
      readonly kind: 'session_expired';
      readonly pesan: string;
    };

export interface UseAuthSessionOptions {
  readonly apiUrl: string | null;
  readonly googleWebClientId?: string;
  readonly initialSession?: AuthSession | null;
  readonly loadStoredSession?: () => Promise<AuthSession | null>;
  readonly saveStoredSession?: (session: AuthSession) => Promise<void>;
  readonly clearStoredSession?: () => Promise<void>;
  readonly signInGoogleAccount?: (options: {
    readonly webClientId?: string;
  }) => Promise<GoogleSignInResult>;
  readonly signOutGoogleAccount?: () => Promise<void>;
  readonly loginApi?: typeof loginWithGoogle;
  readonly logoutApi?: typeof logoutSession;
  readonly getNowMs?: () => number;
}

export interface AuthSessionController {
  readonly status: AuthStatus;
  readonly session: AuthSession | null;
  readonly isSigningIn: boolean;
  readonly isSigningOut: boolean;
  readonly banner: AuthBanner | null;
  readonly signInWithGoogle: () => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly handleSessionExpired: () => void;
}

function resolveInitialState(
  initialSession: AuthSession | null | undefined,
  getNowMs: () => number
): { readonly status: AuthStatus; readonly session: AuthSession | null } {
  if (initialSession === undefined) {
    return { status: 'hydrating', session: null };
  }

  if (initialSession !== null && !isSessionExpired(initialSession, getNowMs())) {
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
}: UseAuthSessionOptions): AuthSessionController {
  const initialState = resolveInitialState(initialSession, getNowMs);

  const [status, setStatus] = useState<AuthStatus>(initialState.status);
  const [session, setSession] = useState<AuthSession | null>(
    initialState.session
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [banner, setBanner] = useState<AuthBanner | null>(null);

  const sessionRef = useRef<AuthSession | null>(initialState.session);
  const signingInRef = useRef(false);
  const signingOutRef = useRef(false);
  const revisionRef = useRef(0);
  const hasHydratedRef = useRef(initialSession !== undefined);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (hasHydratedRef.current) {
      return;
    }
    hasHydratedRef.current = true;

    const currentRevision = revisionRef.current;

    const hydrate = async () => {
      let stored: AuthSession | null = null;
      try {
        stored = await loadStoredSession();
      } catch {
        stored = null;
      }

      if (!mountedRef.current || revisionRef.current !== currentRevision) {
        return;
      }

      if (!stored) {
        sessionRef.current = null;
        setSession(null);
        setStatus('signed_out');
        return;
      }

      if (isSessionExpired(stored, getNowMs())) {
        await clearStoredSession();
        if (!mountedRef.current || revisionRef.current !== currentRevision) {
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
    };

    void hydrate();
  }, [clearStoredSession, getNowMs, loadStoredSession]);

  const signInWithGoogle = useCallback(async () => {
    if (signingInRef.current || signingOutRef.current) {
      return;
    }

    const normalizedApiUrl = apiUrl?.trim() ?? '';
    if (!normalizedApiUrl) {
      setBanner({
        kind: 'error',
        pesan: MISSING_API_URL_MESSAGE,
      });
      return;
    }

    signingInRef.current = true;
    const actionRevision = revisionRef.current + 1;
    revisionRef.current = actionRevision;
    setIsSigningIn(true);
    setBanner(null);

    try {
      const googleResult = await signInGoogleAccount({
        webClientId: googleWebClientId,
      });

      if (!mountedRef.current || revisionRef.current !== actionRevision) {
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
          pesan: googleResult.pesan,
        });
        return;
      }

      const apiResult = await loginApi({
        apiUrl: normalizedApiUrl,
        idToken: googleResult.idToken,
      });

      if (!mountedRef.current || revisionRef.current !== actionRevision) {
        return;
      }

      if (apiResult.kind !== 'success') {
        setBanner({
          kind: 'error',
          pesan: apiResult.pesan,
        });
        return;
      }

      try {
        await saveStoredSession(apiResult.session);
      } catch {
        if (mountedRef.current && revisionRef.current === actionRevision) {
          setBanner({
            kind: 'error',
            pesan: SAVE_SESSION_ERROR_MESSAGE,
          });
        }
        return;
      }

      if (!mountedRef.current || revisionRef.current !== actionRevision) {
        return;
      }

      sessionRef.current = apiResult.session;
      setSession(apiResult.session);
      setBanner(null);
      setStatus('signed_in');
    } finally {
      signingInRef.current = false;
      if (mountedRef.current) {
        setIsSigningIn(false);
      }
    }
  }, [
    apiUrl,
    googleWebClientId,
    loginApi,
    saveStoredSession,
    signInGoogleAccount,
  ]);

  const signOut = useCallback(async () => {
    if (signingOutRef.current || signingInRef.current) {
      return;
    }

    signingOutRef.current = true;
    const actionRevision = revisionRef.current + 1;
    revisionRef.current = actionRevision;
    const activeToken = sessionRef.current?.token ?? null;
    const normalizedApiUrl = apiUrl?.trim() ?? '';

    setIsSigningOut(true);

    try {
      if (activeToken && normalizedApiUrl) {
        try {
          await logoutApi({
            apiUrl: normalizedApiUrl,
            token: activeToken,
          });
        } catch {
          // Local session must still be deleted regardless of server or network failures.
        }
      }

      try {
        await signOutGoogleAccount();
      } catch {
        // Best-effort Google SDK sign-out; never block local session cleanup.
      }
    } finally {
      await clearStoredSession();
      sessionRef.current = null;
      signingOutRef.current = false;

      if (mountedRef.current) {
        setSession(null);
        setBanner(null);
        setStatus('signed_out');
        setIsSigningOut(false);
      }
    }
  }, [apiUrl, clearStoredSession, logoutApi, signOutGoogleAccount]);

  const handleSessionExpired = useCallback(() => {
    revisionRef.current += 1;
    sessionRef.current = null;
    signingInRef.current = false;
    signingOutRef.current = false;

    void clearStoredSession();

    if (mountedRef.current) {
      setSession(null);
      setIsSigningIn(false);
      setIsSigningOut(false);
      setStatus('signed_out');
      setBanner({
        kind: 'session_expired',
        pesan: SESSION_EXPIRED_BANNER_MESSAGE,
      });
    }
  }, [clearStoredSession]);

  return {
    status,
    session,
    isSigningIn,
    isSigningOut,
    banner,
    signInWithGoogle,
    signOut,
    handleSessionExpired,
  };
}
