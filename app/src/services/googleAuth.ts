export type GoogleAuthUnavailableReason =
  | 'missing_client_id'
  | 'unsupported_runtime'
  | 'play_services_unavailable';

export type GoogleSignInResult =
  | {
      readonly kind: 'success';
      readonly idToken: string;
    }
  | {
      readonly kind: 'cancelled';
    }
  | {
      readonly kind: 'unavailable';
      readonly reason: GoogleAuthUnavailableReason;
      readonly message: string;
    }
  | {
      readonly kind: 'error';
      readonly message: string;
    };

export interface GoogleSigninLike {
  readonly configure: (options?: { readonly webClientId?: string }) => void;
  readonly hasPlayServices?: (options?: {
    readonly showPlayServicesUpdateDialog: boolean;
  }) => Promise<boolean>;
  readonly signIn: () => Promise<
    | {
        readonly type: 'success';
        readonly data?: { readonly idToken?: string | null } | null;
      }
    | {
        readonly type: 'cancelled';
        readonly data?: null;
      }
  >;
  readonly signOut?: () => Promise<unknown>;
}

export interface GoogleSigninModuleLike {
  readonly GoogleSignin?: GoogleSigninLike;
  readonly statusCodes?: {
    readonly SIGN_IN_CANCELLED?: string;
    readonly IN_PROGRESS?: string;
    readonly PLAY_SERVICES_NOT_AVAILABLE?: string;
  };
}

export interface SignInWithGoogleAccountOptions {
  readonly webClientId?: string;
  readonly googleModule?: GoogleSigninModuleLike | null;
}

export interface SignOutGoogleAccountOptions {
  readonly webClientId?: string;
  readonly googleModule?: GoogleSigninModuleLike | null;
}

const MISSING_CLIENT_ID_MESSAGE =
  'Login Google belum dikonfigurasi. Isi EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID di berkas app/.env terlebih dahulu.';
const UNSUPPORTED_RUNTIME_MESSAGE =
  'Login Google hanya tersedia di Development Build Android/iOS, bukan Expo Go.';
const PLAY_SERVICES_UNAVAILABLE_MESSAGE =
  'Layanan Google Play tidak tersedia atau perlu diperbarui di perangkat ini.';
const MISSING_ID_TOKEN_MESSAGE =
  'Token login Google tidak diterima. Periksa EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID dan coba lagi.';
const GENERIC_GOOGLE_ERROR_MESSAGE =
  'Gagal masuk dengan Google. Coba lagi beberapa saat.';
const IN_PROGRESS_MESSAGE = 'Proses masuk dengan Google sedang berlangsung.';

function loadNativeGoogleSignin(): GoogleSigninModuleLike | null {
  try {
    // Lazy require prevents Expo Go and Jest from crashing at import time when the native module is absent.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-google-signin/google-signin') as GoogleSigninModuleLike;
  } catch {
    return null;
  }
}

function getErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return null;
  }

  const code = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * Triggers native Google Sign-In and returns only the Google ID token.
 * Never logs idToken or user profile details.
 */
export async function signInWithGoogleAccount({
  webClientId,
  googleModule,
}: SignInWithGoogleAccountOptions = {}): Promise<GoogleSignInResult> {
  const trimmedClientId = webClientId?.trim() ?? '';
  if (trimmedClientId.length === 0) {
    return {
      kind: 'unavailable',
      reason: 'missing_client_id',
      message: MISSING_CLIENT_ID_MESSAGE,
    };
  }

  const mod =
    googleModule !== undefined ? googleModule : loadNativeGoogleSignin();
  const googleSignin = mod?.GoogleSignin;
  if (
    !googleSignin ||
    typeof googleSignin.configure !== 'function' ||
    typeof googleSignin.signIn !== 'function'
  ) {
    return {
      kind: 'unavailable',
      reason: 'unsupported_runtime',
      message: UNSUPPORTED_RUNTIME_MESSAGE,
    };
  }

  try {
    googleSignin.configure({
      webClientId: trimmedClientId,
    });

    if (typeof googleSignin.hasPlayServices === 'function') {
      await googleSignin.hasPlayServices({
        showPlayServicesUpdateDialog: true,
      });
    }

    const response = await googleSignin.signIn();

    if (response.type === 'cancelled') {
      return { kind: 'cancelled' };
    }

    const rawIdToken = response.data?.idToken;
    const idToken = typeof rawIdToken === 'string' ? rawIdToken.trim() : '';
    if (idToken.length === 0) {
      return {
        kind: 'error',
        message: MISSING_ID_TOKEN_MESSAGE,
      };
    }

    return {
      kind: 'success',
      idToken,
    };
  } catch (error) {
    const code = getErrorCode(error);
    const codes = mod?.statusCodes;

    if (code !== null && code === codes?.SIGN_IN_CANCELLED) {
      return { kind: 'cancelled' };
    }

    if (code !== null && code === codes?.PLAY_SERVICES_NOT_AVAILABLE) {
      return {
        kind: 'unavailable',
        reason: 'play_services_unavailable',
        message: PLAY_SERVICES_UNAVAILABLE_MESSAGE,
      };
    }

    if (code !== null && code === codes?.IN_PROGRESS) {
      return {
        kind: 'error',
        message: IN_PROGRESS_MESSAGE,
      };
    }

    return {
      kind: 'error',
      message: GENERIC_GOOGLE_ERROR_MESSAGE,
    };
  }
}

/**
 * Best-effort sign-out from the native Google SDK so the account chooser appears on next login.
 * Always calls configure() first because Android requires configuration after an app restart
 * even when signIn() was never called in the current process. Never throws.
 */
export async function signOutGoogleAccount({
  webClientId,
  googleModule,
}: SignOutGoogleAccountOptions = {}): Promise<void> {
  const mod =
    googleModule !== undefined ? googleModule : loadNativeGoogleSignin();
  const googleSignin = mod?.GoogleSignin;
  if (!googleSignin || typeof googleSignin.signOut !== 'function') {
    return;
  }

  try {
    if (typeof googleSignin.configure === 'function') {
      const trimmedClientId = webClientId?.trim() ?? '';
      googleSignin.configure(
        trimmedClientId.length > 0 ? { webClientId: trimmedClientId } : {}
      );
    }

    await googleSignin.signOut();
  } catch {
    // Ignore native SDK sign-out errors; local server token removal is authoritative.
  }
}
