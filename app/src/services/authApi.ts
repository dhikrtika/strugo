import {
  createRequestAbortScope,
  DEFAULT_REQUEST_TIMEOUT_MS,
  getTrustedApiErrorMessage,
  parseApiError,
  readResponseJsonWithAbort,
  type FetchLike,
} from './apiErrors';
import {
  isSessionExpired,
  parseAuthSession,
  type AuthSession,
} from './sessionStorage';

export const MAX_GOOGLE_ID_TOKEN_LENGTH = 10000;
export { DEFAULT_REQUEST_TIMEOUT_MS };

export type LoginWithGoogleResult =
  | {
      readonly kind: 'success';
      readonly session: AuthSession;
    }
  | {
      readonly kind: 'auth_failed';
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly kind: 'validation_error';
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly kind: 'timeout';
      readonly message: string;
    }
  | {
      readonly kind: 'aborted';
    }
  | {
      readonly kind: 'network_error';
      readonly message: string;
    }
  | {
      readonly kind: 'server_error';
      readonly status: number;
      readonly code?: string;
      readonly message: string;
    };

export type LogoutSessionResult =
  | {
      readonly kind: 'logged_out';
    }
  | {
      readonly kind: 'session_invalid';
      readonly code?: string;
      readonly message: string;
    }
  | {
      readonly kind: 'timeout';
      readonly message: string;
    }
  | {
      readonly kind: 'aborted';
    }
  | {
      readonly kind: 'network_error';
      readonly message: string;
    }
  | {
      readonly kind: 'server_error';
      readonly status: number;
      readonly code?: string;
      readonly message: string;
    };

export interface LoginWithGoogleOptions {
  readonly apiUrl: string;
  readonly idToken: string;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly getNowMs?: () => number;
}

export interface LogoutSessionOptions {
  readonly apiUrl: string;
  readonly token: string;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

const DEFAULT_NETWORK_ERROR_MESSAGE =
  'Tidak ada koneksi internet atau server tidak terjangkau. Coba lagi nanti.';
const DEFAULT_LOGIN_TIMEOUT_MESSAGE =
  'Waktu tunggu server habis saat masuk. Coba masuk lagi.';
const DEFAULT_LOGOUT_TIMEOUT_MESSAGE =
  'Waktu tunggu server habis saat keluar dari sesi.';
const DEFAULT_LOGIN_FAILED_MESSAGE =
  'Login Google gagal diverifikasi. Coba masuk lagi.';
const DEFAULT_VALIDATION_ERROR_MESSAGE =
  'Data login Google tidak valid. Coba masuk lagi.';
const DEFAULT_SERVER_ERROR_MESSAGE =
  'Server sedang bermasalah saat memproses login. Coba lagi beberapa saat.';
const DEFAULT_LOGOUT_SESSION_INVALID_MESSAGE =
  'Sesi sudah berakhir di server.';
const DEFAULT_LOGOUT_SERVER_ERROR_MESSAGE =
  'Server sedang bermasalah saat keluar dari sesi.';

/**
 * Exchanges a Google ID token for a Strugo server session via POST /v1/auth/google.
 * Enforces an AbortController timeout across both fetch and body reading, validates
 * strict ISO-8601 expiry and error code allowlist, and never logs tokens.
 */
export async function loginWithGoogle({
  apiUrl,
  idToken,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  signal: externalSignal,
  getNowMs = Date.now,
}: LoginWithGoogleOptions): Promise<LoginWithGoogleResult> {
  if (externalSignal?.aborted) {
    return { kind: 'aborted' };
  }

  const trimmedToken = idToken.trim();
  if (
    trimmedToken.length === 0 ||
    trimmedToken.length > MAX_GOOGLE_ID_TOKEN_LENGTH
  ) {
    return {
      kind: 'validation_error',
      code: 'validation_error',
      message: DEFAULT_VALIDATION_ERROR_MESSAGE,
    };
  }

  const baseUrl = apiUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/v1/auth/google`;
  const abortScope = createRequestAbortScope(timeoutMs, externalSignal);

  try {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id_token: trimmedToken }),
        signal: abortScope.signal,
      });
    } catch {
      if (abortScope.didTimeout()) {
        return {
          kind: 'timeout',
          message: DEFAULT_LOGIN_TIMEOUT_MESSAGE,
        };
      }
      if (abortScope.didExternalAbort()) {
        return { kind: 'aborted' };
      }
      return {
        kind: 'network_error',
        message: DEFAULT_NETWORK_ERROR_MESSAGE,
      };
    }

    if (response.redirected === true) {
      return {
        kind: 'server_error',
        status: response.status,
        message: DEFAULT_SERVER_ERROR_MESSAGE,
      };
    }

    const bodyResult = await readResponseJsonWithAbort(
      response,
      abortScope.signal
    );
    if (!bodyResult.ok && bodyResult.aborted) {
      if (abortScope.didTimeout()) {
        return {
          kind: 'timeout',
          message: DEFAULT_LOGIN_TIMEOUT_MESSAGE,
        };
      }
      return { kind: 'aborted' };
    }

    const body = bodyResult.ok ? bodyResult.value : null;

    if (response.status === 200) {
      const session = parseAuthSession(body);
      if (session && !isSessionExpired(session, getNowMs())) {
        return {
          kind: 'success',
          session,
        };
      }

      return {
        kind: 'server_error',
        status: response.status,
        message: DEFAULT_SERVER_ERROR_MESSAGE,
      };
    }

    const apiError = parseApiError(body);
    const trustedMessage = getTrustedApiErrorMessage(apiError);

    if (response.status === 401) {
      return {
        kind: 'auth_failed',
        code: apiError?.isKnownCode ? apiError.code : 'google_login_failed',
        message: trustedMessage ?? DEFAULT_LOGIN_FAILED_MESSAGE,
      };
    }

    if (response.status === 422) {
      return {
        kind: 'validation_error',
        code: apiError?.isKnownCode ? apiError.code : 'validation_error',
        message: trustedMessage ?? DEFAULT_VALIDATION_ERROR_MESSAGE,
      };
    }

    return {
      kind: 'server_error',
      status: response.status,
      ...(apiError?.isKnownCode ? { code: apiError.code } : {}),
      message: trustedMessage ?? DEFAULT_SERVER_ERROR_MESSAGE,
    };
  } finally {
    abortScope.cleanup();
  }
}

/**
 * Revokes the current device session on the server via DELETE /v1/auth/session.
 * Sends Authorization: Bearer <token> with no request body, enforces an AbortController
 * timeout across both fetch and error body reading, and never logs the token.
 */
export async function logoutSession({
  apiUrl,
  token,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  signal: externalSignal,
}: LogoutSessionOptions): Promise<LogoutSessionResult> {
  if (externalSignal?.aborted) {
    return { kind: 'aborted' };
  }

  const baseUrl = apiUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/v1/auth/session`;
  const abortScope = createRequestAbortScope(timeoutMs, externalSignal);

  try {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'DELETE',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        signal: abortScope.signal,
      });
    } catch {
      if (abortScope.didTimeout()) {
        return {
          kind: 'timeout',
          message: DEFAULT_LOGOUT_TIMEOUT_MESSAGE,
        };
      }
      if (abortScope.didExternalAbort()) {
        return { kind: 'aborted' };
      }
      return {
        kind: 'network_error',
        message: DEFAULT_NETWORK_ERROR_MESSAGE,
      };
    }

    if (response.redirected === true) {
      return {
        kind: 'server_error',
        status: response.status,
        message: DEFAULT_LOGOUT_SERVER_ERROR_MESSAGE,
      };
    }

    if (response.status === 204) {
      return {
        kind: 'logged_out',
      };
    }

    const bodyResult = await readResponseJsonWithAbort(
      response,
      abortScope.signal
    );
    if (!bodyResult.ok && bodyResult.aborted) {
      if (abortScope.didTimeout()) {
        return {
          kind: 'timeout',
          message: DEFAULT_LOGOUT_TIMEOUT_MESSAGE,
        };
      }
      return { kind: 'aborted' };
    }

    const body = bodyResult.ok ? bodyResult.value : null;
    const apiError = parseApiError(body);
    const trustedMessage = getTrustedApiErrorMessage(apiError);

    if (response.status === 401) {
      return {
        kind: 'session_invalid',
        ...(apiError?.isKnownCode ? { code: apiError.code } : {}),
        message: trustedMessage ?? DEFAULT_LOGOUT_SESSION_INVALID_MESSAGE,
      };
    }

    return {
      kind: 'server_error',
      status: response.status,
      ...(apiError?.isKnownCode ? { code: apiError.code } : {}),
      message: trustedMessage ?? DEFAULT_LOGOUT_SERVER_ERROR_MESSAGE,
    };
  } finally {
    abortScope.cleanup();
  }
}
