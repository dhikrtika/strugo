import { parseAuthSession, type AuthSession } from './sessionStorage';
import { type ApiErrorDetail, type FetchLike } from './strukApi';

export const MAX_GOOGLE_ID_TOKEN_LENGTH = 10000;

export type LoginWithGoogleResult =
  | {
      readonly kind: 'success';
      readonly session: AuthSession;
    }
  | {
      readonly kind: 'auth_failed';
      readonly kode: string;
      readonly pesan: string;
    }
  | {
      readonly kind: 'validation_error';
      readonly kode: string;
      readonly pesan: string;
    }
  | {
      readonly kind: 'network_error';
      readonly pesan: string;
    }
  | {
      readonly kind: 'server_error';
      readonly status: number;
      readonly kode?: string;
      readonly pesan: string;
    };

export type LogoutSessionResult =
  | {
      readonly kind: 'logged_out';
    }
  | {
      readonly kind: 'session_invalid';
      readonly kode?: string;
      readonly pesan: string;
    }
  | {
      readonly kind: 'network_error';
      readonly pesan: string;
    }
  | {
      readonly kind: 'server_error';
      readonly status: number;
      readonly kode?: string;
      readonly pesan: string;
    };

export interface LoginWithGoogleOptions {
  readonly apiUrl: string;
  readonly idToken: string;
  readonly fetchImpl?: FetchLike;
}

export interface LogoutSessionOptions {
  readonly apiUrl: string;
  readonly token: string;
  readonly fetchImpl?: FetchLike;
}

const DEFAULT_NETWORK_ERROR_MESSAGE =
  'Tidak ada koneksi internet atau server tidak terjangkau. Coba lagi nanti.';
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseApiError(value: unknown): ApiErrorDetail | null {
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }

  const { kode, pesan, isian } = value.error;
  if (typeof kode !== 'string' || typeof pesan !== 'string') {
    return null;
  }

  let parsedIsian: Record<string, string> | undefined;
  if (isRecord(isian)) {
    parsedIsian = {};
    for (const [key, fieldMsg] of Object.entries(isian)) {
      if (typeof fieldMsg === 'string') {
        parsedIsian[key] = fieldMsg;
      }
    }
  }

  return {
    kode,
    pesan,
    ...(parsedIsian ? { isian: parsedIsian } : {}),
  };
}

async function readJsonSafely(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Exchanges a Google ID token for a Strugo server session via POST /v1/auth/google.
 * Sends no Authorization header and never logs id_token or the returned session token.
 */
export async function loginWithGoogle({
  apiUrl,
  idToken,
  fetchImpl = fetch,
}: LoginWithGoogleOptions): Promise<LoginWithGoogleResult> {
  const trimmedToken = idToken.trim();
  if (
    trimmedToken.length === 0 ||
    trimmedToken.length > MAX_GOOGLE_ID_TOKEN_LENGTH
  ) {
    return {
      kind: 'validation_error',
      kode: 'isian_tidak_valid',
      pesan: DEFAULT_VALIDATION_ERROR_MESSAGE,
    };
  }

  const baseUrl = apiUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/v1/auth/google`;

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id_token: trimmedToken }),
    });
  } catch {
    return {
      kind: 'network_error',
      pesan: DEFAULT_NETWORK_ERROR_MESSAGE,
    };
  }

  const body = await readJsonSafely(response);

  if (response.status === 200) {
    const session = parseAuthSession(body);
    if (session) {
      return {
        kind: 'success',
        session,
      };
    }

    return {
      kind: 'server_error',
      status: response.status,
      pesan: DEFAULT_SERVER_ERROR_MESSAGE,
    };
  }

  const apiError = parseApiError(body);

  if (response.status === 401) {
    return {
      kind: 'auth_failed',
      kode: apiError?.kode || 'login_google_gagal',
      pesan: apiError?.pesan || DEFAULT_LOGIN_FAILED_MESSAGE,
    };
  }

  if (response.status === 422) {
    return {
      kind: 'validation_error',
      kode: apiError?.kode || 'isian_tidak_valid',
      pesan: apiError?.pesan || DEFAULT_VALIDATION_ERROR_MESSAGE,
    };
  }

  return {
    kind: 'server_error',
    status: response.status,
    ...(apiError ? { kode: apiError.kode } : {}),
    pesan: apiError?.pesan || DEFAULT_SERVER_ERROR_MESSAGE,
  };
}

/**
 * Revokes the current device session on the server via DELETE /v1/auth/session.
 * Sends Authorization: Bearer <token> with no request body and never logs the token.
 */
export async function logoutSession({
  apiUrl,
  token,
  fetchImpl = fetch,
}: LogoutSessionOptions): Promise<LogoutSessionResult> {
  const baseUrl = apiUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/v1/auth/session`;

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    return {
      kind: 'network_error',
      pesan: DEFAULT_NETWORK_ERROR_MESSAGE,
    };
  }

  if (response.status === 204) {
    return {
      kind: 'logged_out',
    };
  }

  const body = await readJsonSafely(response);
  const apiError = parseApiError(body);

  if (response.status === 401) {
    return {
      kind: 'session_invalid',
      ...(apiError ? { kode: apiError.kode } : {}),
      pesan: apiError?.pesan || DEFAULT_LOGOUT_SESSION_INVALID_MESSAGE,
    };
  }

  return {
    kind: 'server_error',
    status: response.status,
    ...(apiError ? { kode: apiError.kode } : {}),
    pesan: apiError?.pesan || DEFAULT_LOGOUT_SERVER_ERROR_MESSAGE,
  };
}
