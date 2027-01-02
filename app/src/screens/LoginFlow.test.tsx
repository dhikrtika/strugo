import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { type ShareIntent } from 'expo-share-intent';
import { AppState, type AppStateStatus } from 'react-native';

import { StrugoApp } from '../../App';
import {
  SESSION_EXPIRED_BANNER_MESSAGE,
  useAuthSession,
} from '../hooks/useAuthSession';
import { type FetchLike } from '../services/apiErrors';
import { loginWithGoogle, logoutSession } from '../services/authApi';
import { type GoogleSignInResult } from '../services/googleAuth';
import { type AuthSession } from '../services/sessionStorage';
import { submitReceiptText } from '../services/strukApi';

interface MockShareIntentHookValue {
  isReady: boolean;
  hasShareIntent: boolean;
  shareIntent: ShareIntent;
  resetShareIntent: jest.Mock;
  error: string | null;
}

const EMPTY_SHARE_INTENT: ShareIntent = {
  files: null,
  text: null,
  webUrl: null,
  type: null,
};

let mockShareState: MockShareIntentHookValue = {
  isReady: true,
  hasShareIntent: false,
  shareIntent: EMPTY_SHARE_INTENT,
  resetShareIntent: jest.fn(),
  error: null,
};

jest.mock('expo-share-intent', () => ({
  useShareIntent: () => mockShareState,
}));

jest.mock('expo-file-system', () => ({
  FileMode: { ReadOnly: 'r' },
  File: class MockFile {
    readonly uri: string;
    readonly exists = true;
    readonly size = 12000;

    constructor(uri: string) {
      this.uri = uri;
    }

    open() {
      return {
        offset: 0,
        readBytes: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
        close: () => {},
      };
    }
  },
}));

jest.mock('expo-crypto', () => {
  const actual =
    jest.requireActual<typeof import('expo-crypto')>('expo-crypto');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodeCrypto = require('crypto') as {
    readonly createHash: (algorithm: string) => {
      readonly update: (value: string) => {
        readonly digest: (encoding: 'hex') => string;
      };
    };
  };
  return {
    ...actual,
    digestStringAsync: jest.fn(async (_algorithm: string, data: string) =>
      nodeCrypto.createHash('sha256').update(data).digest('hex')
    ),
  };
});

const FAKE_API_URL = 'http://10.0.2.2:8000';
const FAKE_CLIENT_ID = '1234567890-sample.apps.googleusercontent.com';
const FAKE_GOOGLE_ID_TOKEN_A = 'sample-google-id-token-account-a';
const FAKE_GOOGLE_ID_TOKEN_B = 'sample-google-id-token-account-b';
const FAKE_SESSION_A: AuthSession = {
  token: 'sample-session-token-account-a',
  expires_at: '2027-01-27T05:00:00Z',
};
const FAKE_SESSION_B: AuthSession = {
  token: 'sample-session-token-account-b',
  expires_at: '2027-01-27T05:00:00Z',
};
const EXPIRED_SESSION: AuthSession = {
  token: 'sample-expired-session-token',
  expires_at: '2025-01-01T00:00:00Z',
};
const FIXED_NOW_MS = Date.parse('2026-12-28T05:00:00Z');

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function createImageShareIntent(
  uri: string = 'file:///data/user/0/com.strugo.app/cache/fake-receipt.jpg'
): ShareIntent {
  return {
    type: 'media',
    text: null,
    webUrl: null,
    files: [
      {
        path: uri,
        mimeType: 'image/jpeg',
        fileName: 'fake-receipt.jpg',
        size: 12000,
        width: 1080,
        height: 1920,
        duration: null,
      },
    ],
  };
}

describe('Login & Auth Session Flow', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;
  const originalClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = FAKE_API_URL;
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = FAKE_CLIENT_ID;
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    }
    if (originalClientId === undefined) {
      delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    } else {
      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = originalClientId;
    }
  });

  it('restores a valid persisted session from secure storage on app reopen', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION_A);

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    expect(loadStoredSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('logout-button')).toBeTruthy();
  });

  it('clears an expired session on startup and opens LoginScreen calmly without banners', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(EXPIRED_SESSION);
    const clearStoredSession = jest.fn().mockResolvedValue(true);

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('login-error-banner')).toBeNull();
    expect(screen.queryByTestId('login-session-expired-banner')).toBeNull();
  });

  it('saves session on successful Google sign-in, navigates to Home, and logs nothing', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const signInGoogleAccount = jest
      .fn<Promise<GoogleSignInResult>, [{ readonly webClientId?: string }]>()
      .mockResolvedValue({
        kind: 'success',
        idToken: FAKE_GOOGLE_ID_TOKEN_A,
      });

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION_A));

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        loginApi={(opts) => loginWithGoogle({ ...opts, fetchImpl: fetchMock })}
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    expect(screen.getByTestId('login-privacy-note')).toHaveTextContent(
      'Foto struk dibaca di HP dan tidak pernah dikirim ke server.'
    );

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    expect(signInGoogleAccount).toHaveBeenCalledWith({
      webClientId: FAKE_CLIENT_ID,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(saveStoredSession).toHaveBeenCalledWith(FAKE_SESSION_A);

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('stays silently on LoginScreen without error banners when the user cancels Google Sign-In', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();
    const signInGoogleAccount = jest
      .fn<Promise<GoogleSignInResult>, [{ readonly webClientId?: string }]>()
      .mockResolvedValue({ kind: 'cancelled' });

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        loginApi={(opts) => loginWithGoogle({ ...opts, fetchImpl: fetchMock })}
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(signInGoogleAccount).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByTestId('login-screen')).toBeTruthy();
    expect(screen.queryByTestId('login-error-banner')).toBeNull();
    expect(screen.queryByTestId('login-session-expired-banner')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(saveStoredSession).not.toHaveBeenCalled();
  });

  it('shows server error message on LoginScreen when POST /v1/auth/google returns 401 google_login_failed', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN_A,
    });
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            code: 'google_login_failed',
            message: 'Login Google gagal. Coba lagi.',
          },
        })
      );

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        loginApi={(opts) => loginWithGoogle({ ...opts, fetchImpl: fetchMock })}
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-error-banner')).toBeTruthy();
    });

    expect(screen.getByTestId('login-error-banner')).toHaveTextContent(
      'Login Google gagal. Coba lagi.'
    );
    expect(saveStoredSession).not.toHaveBeenCalled();
    expect(screen.queryByTestId('home-screen')).toBeNull();
  });

  it('shows offline error banner on LoginScreen when network is unavailable', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN_A,
    });
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValue(new TypeError('Network request failed'));

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        loginApi={(opts) => loginWithGoogle({ ...opts, fetchImpl: fetchMock })}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-error-banner')).toBeTruthy();
    });

    expect(screen.getByTestId('login-error-banner')).toHaveTextContent(
      /koneksi internet|server tidak terjangkau/i
    );
  });

  it('stops loading and shows an Indonesian timeout banner when login times out', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN_A,
    });
    const stalledFetch = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('AbortError'));
          });
        })
    );

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: stalledFetch })
        }
        requestTimeoutMs={25}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-error-banner')).toBeTruthy();
    });

    expect(screen.getByTestId('login-error-banner')).toHaveTextContent(
      /Waktu tunggu server habis/i
    );
    expect(screen.getByTestId('google-sign-in-button')).toHaveTextContent(
      'Masuk dengan Google'
    );
  });

  it('prevents double-taps while sign-in is in flight and shows Memproses masuk...', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const deferred: { resolve?: (result: GoogleSignInResult) => void } = {};
    const signInGoogleAccount = jest.fn(
      () =>
        new Promise<GoogleSignInResult>((resolve) => {
          deferred.resolve = resolve;
        })
    );
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION_A));

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        loginApi={(opts) => loginWithGoogle({ ...opts, fetchImpl: fetchMock })}
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));
    expect(screen.getByTestId('google-sign-in-button')).toHaveTextContent(
      'Memproses masuk...'
    );

    // Second tap while signing in must be ignored.
    await fireEvent.press(screen.getByTestId('google-sign-in-button'));
    expect(signInGoogleAccount).toHaveBeenCalledTimes(1);

    deferred.resolve?.({ kind: 'success', idToken: FAKE_GOOGLE_ID_TOKEN_A });

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
  });

  it('shows a helpful banner when EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is not configured', async () => {
    delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    const loadStoredSession = jest.fn().mockResolvedValue(null);

    await render(
      <StrugoApp
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-error-banner')).toBeTruthy();
    });

    expect(screen.getByTestId('login-error-banner')).toHaveTextContent(
      /EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID/
    );
  });

  it('wipes local token and returns to LoginScreen BEFORE server DELETE /v1/auth/session resolves, passing webClientId to Google sign-out', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION_A);
    const clearStoredSession = jest.fn().mockResolvedValue(true);
    const signOutGoogleAccount = jest.fn().mockResolvedValue(undefined);
    let resolveServerLogout: ((response: Response) => void) | null = null;
    const pendingLogoutFetch = jest.fn<
      ReturnType<FetchLike>,
      Parameters<FetchLike>
    >(
      () =>
        new Promise<Response>((resolve) => {
          resolveServerLogout = resolve;
        })
    );

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        logoutApi={(opts) =>
          logoutSession({ ...opts, fetchImpl: pendingLogoutFetch })
        }
        signOutGoogleAccount={signOutGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // Tapping Keluar opens confirmation sheet; Cancel keeps session intact.
    await fireEvent.press(screen.getByTestId('logout-button'));
    expect(screen.getByTestId('logout-confirm-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('logout-cancel-button'));
    expect(screen.queryByTestId('logout-confirm-sheet')).toBeNull();
    expect(clearStoredSession).not.toHaveBeenCalled();

    // Confirming logout wipes storage and transitions to LoginScreen immediately,
    // even while DELETE /v1/auth/session is still pending.
    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(pendingLogoutFetch).toHaveBeenCalledTimes(1);
    const [url, init] = pendingLogoutFetch.mock.calls[0];
    expect(url).toBe(`${FAKE_API_URL}/v1/auth/session`);
    expect(init?.method).toBe('DELETE');
    expect(init?.headers).toEqual({
      Accept: 'application/json',
      Authorization: `Bearer ${FAKE_SESSION_A.token}`,
    });
    expect(signOutGoogleAccount).toHaveBeenCalledWith({
      webClientId: FAKE_CLIENT_ID,
    });

    // Resolving the slow server call afterwards keeps LoginScreen stable.
    await act(async () => {
      resolveServerLogout?.({
        status: 204,
        ok: true,
        text: jest.fn(),
        json: jest.fn(),
      } as unknown as Response);
    });

    expect(screen.getByTestId('login-screen')).toBeTruthy();
  });

  it('still clears the local token on logout when offline or when server returns 401', async () => {
    const clearStoredSessionOffline = jest.fn().mockResolvedValue(true);
    const offlineFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValue(new TypeError('Network request failed'));

    const offlineRender = await render(
      <StrugoApp
        clearStoredSession={clearStoredSessionOffline}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        logoutApi={(opts) =>
          logoutSession({ ...opts, fetchImpl: offlineFetch })
        }
        signOutGoogleAccount={jest.fn().mockResolvedValue(undefined)}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });
    expect(clearStoredSessionOffline).toHaveBeenCalledTimes(1);
    await offlineRender.unmount();

    const clearStoredSession401 = jest.fn().mockResolvedValue(true);
    const fetch401 = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            code: 'invalid_session',
            message: 'Sesi tidak valid atau sudah berakhir. Silakan login lagi.',
          },
        })
      );

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession401}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        logoutApi={(opts) => logoutSession({ ...opts, fetchImpl: fetch401 })}
        signOutGoogleAccount={jest.fn().mockResolvedValue(undefined)}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });
    expect(clearStoredSession401).toHaveBeenCalledTimes(1);
  });

  it('clears local token and shows calm session expired banner on 401 invalid_session', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION_A);
    const clearStoredSession = jest.fn().mockResolvedValue(true);
    const extractTextMock = jest
      .fn()
      .mockResolvedValue('WARUNG BU SARI\nTotal Rp25.000');
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            code: 'invalid_session',
            message: 'Sesi tidak valid atau sudah berakhir. Silakan login lagi.',
          },
        })
      );

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await render(
      <StrugoApp
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        clearStoredSession={clearStoredSession}
        extractText={extractTextMock}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        submitReceipt={(opts) =>
          submitReceiptText({ ...opts, fetchImpl: fetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-session-expired-banner')).toBeTruthy();
    });

    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('login-session-expired-banner')).toHaveTextContent(
      SESSION_EXPIRED_BANNER_MESSAGE
    );
    expect(screen.queryByTestId('home-screen')).toBeNull();
  });

  it('ignores a stale handleSessionExpired(tokenA) call once Account B is active', async () => {
    const clearStoredSession = jest.fn().mockResolvedValue(true);

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: FAKE_API_URL,
        googleWebClientId: FAKE_CLIENT_ID,
        initialSession: FAKE_SESSION_B,
        clearStoredSession,
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    expect(hook.result.current.status).toBe('signed_in');
    expect(hook.result.current.session?.token).toBe(FAKE_SESSION_B.token);

    let expiredResult = true;
    await act(async () => {
      expiredResult = hook.result.current.handleSessionExpired(
        FAKE_SESSION_A.token
      );
    });

    expect(expiredResult).toBe(false);
    expect(hook.result.current.status).toBe('signed_in');
    expect(hook.result.current.session?.token).toBe(FAKE_SESSION_B.token);
    expect(hook.result.current.banner).toBeNull();
    expect(clearStoredSession).not.toHaveBeenCalled();

    // Matching token DOES sign out Account B.
    await act(async () => {
      expiredResult = hook.result.current.handleSessionExpired(
        FAKE_SESSION_B.token
      );
    });

    expect(expiredResult).toBe(true);
    expect(hook.result.current.status).toBe('signed_out');
    expect(hook.result.current.banner).toEqual({
      kind: 'session_expired',
      message: SESSION_EXPIRED_BANNER_MESSAGE,
    });
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    await hook.unmount();
  });

  it('prevents a slow Account A server logout from clobbering Account B sign-in via actionRevisionRef', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION_A);
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const clearStoredSession = jest.fn().mockResolvedValue(true);
    const signOutGoogleAccount = jest.fn().mockResolvedValue(undefined);

    let resolveAccountALogout: ((res: Response) => void) | null = null;
    const logoutFetchMock = jest.fn<
      ReturnType<FetchLike>,
      Parameters<FetchLike>
    >(
      () =>
        new Promise<Response>((resolve) => {
          resolveAccountALogout = resolve;
        })
    );

    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN_B,
    });
    const loginFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION_B));

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        logoutApi={(opts) =>
          logoutSession({ ...opts, fetchImpl: logoutFetchMock })
        }
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
        signOutGoogleAccount={signOutGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // Sign out Account A; local wipe transitions to LoginScreen while server logout stays pending.
    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    // Sign in as Account B BEFORE Account A's DELETE /v1/auth/session resolves.
    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(saveStoredSession).toHaveBeenCalledWith(FAKE_SESSION_B);

    // Account A's slow server logout now finishes; Account B must remain signed in.
    await act(async () => {
      resolveAccountALogout?.({
        status: 204,
        ok: true,
        text: jest.fn(),
        json: jest.fn(),
      } as unknown as Response);
    });

    expect(screen.getByTestId('home-screen')).toBeTruthy();
    expect(screen.queryByTestId('login-screen')).toBeNull();
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
  });

  it('cleans up an orphaned session if saveSession completes after unmount or invalidation', async () => {
    // Part A: Unmount while saveStoredSession is in flight.
    let resolveSaveOnUnmount: (() => void) | null = null;
    const saveOnUnmount = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSaveOnUnmount = resolve;
        })
    );
    const clearOnUnmount = jest.fn().mockResolvedValue(true);

    const unmountHook = await renderHook(() =>
      useAuthSession({
        apiUrl: FAKE_API_URL,
        googleWebClientId: FAKE_CLIENT_ID,
        initialSession: null,
        saveStoredSession: saveOnUnmount,
        clearStoredSession: clearOnUnmount,
        signInGoogleAccount: jest.fn().mockResolvedValue({
          kind: 'success',
          idToken: FAKE_GOOGLE_ID_TOKEN_A,
        }),
        loginApi: jest.fn().mockResolvedValue({
          kind: 'success',
          session: FAKE_SESSION_A,
        }),
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    let pendingLoginA: Promise<void> | undefined;
    await act(async () => {
      pendingLoginA = unmountHook.result.current.signInWithGoogle();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveOnUnmount).toHaveBeenCalledWith(FAKE_SESSION_A);
    await unmountHook.unmount();

    await act(async () => {
      resolveSaveOnUnmount?.();
      await pendingLoginA;
    });

    expect(clearOnUnmount).toHaveBeenCalledTimes(1);

    // Part B: signOut invalidates actionRevision while saveStoredSession is in flight.
    let resolveSupersededSave: (() => void) | null = null;
    const saveSuperseded = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSupersededSave = resolve;
        })
    );
    const clearSuperseded = jest.fn().mockResolvedValue(true);

    const supersededHook = await renderHook(() =>
      useAuthSession({
        apiUrl: FAKE_API_URL,
        googleWebClientId: FAKE_CLIENT_ID,
        initialSession: null,
        saveStoredSession: saveSuperseded,
        clearStoredSession: clearSuperseded,
        signInGoogleAccount: jest.fn().mockResolvedValue({
          kind: 'success',
          idToken: FAKE_GOOGLE_ID_TOKEN_A,
        }),
        signOutGoogleAccount: jest.fn().mockResolvedValue(undefined),
        loginApi: jest.fn().mockResolvedValue({
          kind: 'success',
          session: FAKE_SESSION_A,
        }),
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    let pendingSupersededLogin: Promise<void> | undefined;
    await act(async () => {
      pendingSupersededLogin = supersededHook.result.current.signInWithGoogle();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveSuperseded).toHaveBeenCalledWith(FAKE_SESSION_A);

    // signOut queues clearSuperseded behind the in-flight saveSuperseded.
    let pendingSignOut: Promise<void> | undefined;
    await act(async () => {
      pendingSignOut = supersededHook.result.current.signOut();
      await Promise.resolve();
    });
    expect(clearSuperseded).not.toHaveBeenCalled();

    // Once the superseded save settles, the queued clear wipes the orphaned session.
    await act(async () => {
      resolveSupersededSave?.();
      await Promise.all([pendingSupersededLogin, pendingSignOut]);
    });

    expect(clearSuperseded).toHaveBeenCalled();
    expect(supersededHook.result.current.status).toBe('signed_out');
    expect(supersededHook.result.current.session).toBeNull();
    expect(supersededHook.result.current.isSigningIn).toBe(false);
    await supersededHook.unmount();
  });

  it('blocks Share processing while signing out, deletes cached file, and never leaks it to Account B', async () => {
    const cachedImageUri =
      'file:///data/user/0/com.strugo.app/cache/logout-race-receipt.jpg';
    let resolveClearStorage: ((deleted: boolean) => void) | null = null;
    const slowClearSession = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveClearStorage = resolve;
        })
    );
    const cleanupCachedImage = jest.fn().mockResolvedValue(true);
    const extractTextMock = jest.fn().mockResolvedValue('WARUNG\nRp25.000');
    const submitReceiptMock = jest.fn();
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN_B,
    });
    const loginFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION_B));

    const { rerender } = await render(
      <StrugoApp
        cleanupCachedImage={cleanupCachedImage}
        clearStoredSession={slowClearSession}
        extractText={extractTextMock}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        logoutApi={jest.fn().mockResolvedValue({ kind: 'logged_out' })}
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
        signOutGoogleAccount={jest.fn().mockResolvedValue(undefined)}
        submitReceipt={submitReceiptMock}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // Begin Account A logout; clearStoredSession is still pending so isSigningOut === true.
    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));
    expect(screen.getByTestId('logout-button')).toHaveTextContent('Keluar...');

    // A receipt Share Intent arrives while Account A is mid-logout.
    const resetShareIntentMock = jest.fn();
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(cachedImageUri),
      resetShareIntent: resetShareIntentMock,
      error: null,
    };

    await rerender(
      <StrugoApp
        cleanupCachedImage={cleanupCachedImage}
        clearStoredSession={slowClearSession}
        extractText={extractTextMock}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        logoutApi={jest.fn().mockResolvedValue({ kind: 'logged_out' })}
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
        signOutGoogleAccount={jest.fn().mockResolvedValue(undefined)}
        submitReceipt={submitReceiptMock}
      />
    );

    expect(resetShareIntentMock).toHaveBeenCalledTimes(1);
    expect(cleanupCachedImage).toHaveBeenCalledWith(cachedImageUri);
    expect(extractTextMock).not.toHaveBeenCalled();
    expect(submitReceiptMock).not.toHaveBeenCalled();

    // Finish Account A logout and clear share intent.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveClearStorage?.(true);
    });

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    // Sign in as Account B -> HomeScreen must be clean with no leaked receipt UI.
    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(screen.getByTestId('api-url-status')).toBeTruthy();
    expect(screen.queryByTestId('receipt-saved')).toBeNull();
    expect(screen.queryByTestId('receipt-error')).toBeNull();
    expect(extractTextMock).not.toHaveBeenCalled();
    expect(submitReceiptMock).not.toHaveBeenCalled();
  });

  it('re-checks session expiry on AppState foreground resume and returns to Login when expired', async () => {
    let appStateListener: ((state: AppStateStatus) => void) | null = null;
    const removeListenerMock = jest.fn();
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListener = listener;
        return { remove: removeListenerMock };
      });

    let currentNowMs = FIXED_NOW_MS;
    const clearStoredSession = jest.fn().mockResolvedValue(true);

    const rendered = await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        getNowMs={() => currentNowMs}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // Returning to active while still valid keeps the user signed in.
    await act(async () => {
      appStateListener?.('background');
      appStateListener?.('active');
    });
    expect(screen.getByTestId('home-screen')).toBeTruthy();
    expect(clearStoredSession).not.toHaveBeenCalled();

    // Advance clock past expires_at and return to foreground.
    currentNowMs = Date.parse('2027-01-27T05:00:01Z');
    await act(async () => {
      appStateListener?.('background');
      appStateListener?.('active');
    });

    await waitFor(() => {
      expect(screen.getByTestId('login-session-expired-banner')).toBeTruthy();
    });

    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('login-session-expired-banner')).toHaveTextContent(
      SESSION_EXPIRED_BANNER_MESSAGE
    );

    await rendered.unmount();
    expect(removeListenerMock).toHaveBeenCalledTimes(1);
  });

  it('deletes a non-image file shared while signed out and does not leak a stale error onto Home after login', async () => {
    const cachedPdfUri = 'file:///data/user/0/com.strugo.app/cache/notes.pdf';
    const cleanupCachedImage = jest.fn().mockResolvedValue(true);
    const resetShareIntentMock = jest.fn();
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN_A,
    });
    const loginFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION_A));

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: {
        type: 'file',
        text: null,
        webUrl: null,
        files: [
          {
            path: cachedPdfUri,
            mimeType: 'application/pdf',
            fileName: 'notes.pdf',
            size: 2048,
            width: null,
            height: null,
            duration: null,
          },
        ],
      },
      resetShareIntent: resetShareIntentMock,
      error: null,
    };

    const { rerender } = await render(
      <StrugoApp
        cleanupCachedImage={cleanupCachedImage}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(null)}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    expect(resetShareIntentMock).toHaveBeenCalledTimes(1);
    expect(cleanupCachedImage).toHaveBeenCalledWith(cachedPdfUri);

    // Clear active share intent and sign in.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        cleanupCachedImage={cleanupCachedImage}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(null)}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        saveStoredSession={saveStoredSession}
        signInGoogleAccount={signInGoogleAccount}
      />
    );

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // HomeScreen must show the normal home cards with NO leaked receipt-error card.
    expect(screen.getByTestId('api-url-status')).toBeTruthy();
    expect(screen.queryByTestId('receipt-error')).toBeNull();
    expect(screen.queryByTestId('receipt-auth-required')).toBeNull();
  });

  it('serializes clearSession and saveSession so a slow clear never deletes a newly saved session', async () => {
    let persistedSession: AuthSession | null = FAKE_SESSION_A;
    const operationOrder: string[] = [];
    let resolveSlowClear: (() => void) | null = null;

    const slowClearSession = jest.fn(async () => {
      operationOrder.push('clear:start');
      await new Promise<void>((resolve) => {
        resolveSlowClear = resolve;
      });
      persistedSession = null;
      operationOrder.push('clear:end');
      return true;
    });

    const saveStoredSession = jest.fn(async (nextSession: AuthSession) => {
      operationOrder.push('save:start');
      persistedSession = nextSession;
      operationOrder.push('save:end');
    });

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: FAKE_API_URL,
        googleWebClientId: FAKE_CLIENT_ID,
        initialSession: FAKE_SESSION_A,
        saveStoredSession,
        clearStoredSession: slowClearSession,
        signInGoogleAccount: jest.fn().mockResolvedValue({
          kind: 'success',
          idToken: FAKE_GOOGLE_ID_TOKEN_B,
        }),
        loginApi: jest.fn().mockResolvedValue({
          kind: 'success',
          session: FAKE_SESSION_B,
        }),
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    // Trigger an async clearSession via handleSessionExpired, then sign in immediately.
    let pendingLogin: Promise<void> | undefined;
    await act(async () => {
      hook.result.current.handleSessionExpired(FAKE_SESSION_A.token);
      pendingLogin = hook.result.current.signInWithGoogle();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // saveStoredSession MUST wait until the earlier clearStoredSession settles.
    expect(slowClearSession).toHaveBeenCalledTimes(1);
    expect(saveStoredSession).not.toHaveBeenCalled();
    expect(operationOrder).toEqual(['clear:start']);

    await act(async () => {
      resolveSlowClear?.();
      await pendingLogin;
    });

    expect(operationOrder).toEqual([
      'clear:start',
      'clear:end',
      'save:start',
      'save:end',
    ]);
    expect(persistedSession).toEqual(FAKE_SESSION_B);
    expect(hook.result.current.status).toBe('signed_in');
    expect(hook.result.current.session).toEqual(FAKE_SESSION_B);
    await hook.unmount();
  });

  it('waits for pending GoogleSignin.signOut() to settle before invoking signInWithGoogleAccount()', async () => {
    let resolveGoogleSignOut: (() => void) | null = null;
    const signOutGoogleAccount = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveGoogleSignOut = resolve;
        })
    );
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success' as const,
      idToken: FAKE_GOOGLE_ID_TOKEN_B,
    });
    const loginFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION_B));

    const firstRender = await render(
      <StrugoApp
        clearStoredSession={jest.fn().mockResolvedValue(true)}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        logoutApi={jest.fn().mockResolvedValue({ kind: 'logged_out' })}
        saveStoredSession={jest.fn().mockResolvedValue(undefined)}
        signInGoogleAccount={signInGoogleAccount}
        signOutGoogleAccount={signOutGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // Sign out: local storage clears immediately, while native Google sign-out stays pending.
    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });
    expect(signOutGoogleAccount).toHaveBeenCalledTimes(1);

    // Start the next login while native Google sign-out is still running.
    await fireEvent.press(screen.getByTestId('google-sign-in-button'));
    expect(screen.getByTestId('google-sign-in-button')).toHaveTextContent(
      'Memproses masuk...'
    );
    expect(signInGoogleAccount).not.toHaveBeenCalled();

    // Settling Google sign-out allows Google sign-in to proceed cleanly.
    await act(async () => {
      resolveGoogleSignOut?.();
    });

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(signInGoogleAccount).toHaveBeenCalledTimes(1);
    await firstRender.unmount();

    // Also verify a rejecting Google sign-out never blocks the next sign-in.
    let rejectGoogleSignOut: ((error: Error) => void) | null = null;
    const failingGoogleSignOut = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectGoogleSignOut = reject;
        })
    );
    const secondSignInGoogle = jest.fn().mockResolvedValue({
      kind: 'success' as const,
      idToken: FAKE_GOOGLE_ID_TOKEN_B,
    });

    await render(
      <StrugoApp
        clearStoredSession={jest.fn().mockResolvedValue(true)}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        logoutApi={jest.fn().mockResolvedValue({ kind: 'logged_out' })}
        saveStoredSession={jest.fn().mockResolvedValue(undefined)}
        signInGoogleAccount={secondSignInGoogle}
        signOutGoogleAccount={failingGoogleSignOut}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('google-sign-in-button'));
    expect(secondSignInGoogle).not.toHaveBeenCalled();

    await act(async () => {
      rejectGoogleSignOut?.(new Error('Google SDK signOut error'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(secondSignInGoogle).toHaveBeenCalledTimes(1);
  });

  it('shows the signed-out re-share message on LoginScreen even while DELETE /v1/auth/session is still pending', async () => {
    const preTransitionUri =
      'file:///data/user/0/com.strugo.app/cache/pre-transition-receipt.jpg';
    const postTransitionUri =
      'file:///data/user/0/com.strugo.app/cache/post-transition-receipt.jpg';
    let resolveClearStorage: ((deleted: boolean) => void) | null = null;
    let resolveServerLogout: ((res: Response) => void) | null = null;

    const slowClearSession = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveClearStorage = resolve;
        })
    );
    const pendingLogoutFetch = jest.fn<
      ReturnType<FetchLike>,
      Parameters<FetchLike>
    >(
      () =>
        new Promise<Response>((resolve) => {
          resolveServerLogout = resolve;
        })
    );
    const cleanupCachedImage = jest.fn().mockResolvedValue(true);
    const extractTextMock = jest.fn();

    const renderProps = {
      cleanupCachedImage,
      clearStoredSession: slowClearSession,
      extractText: extractTextMock,
      getNowMs: () => FIXED_NOW_MS,
      loadStoredSession: jest.fn().mockResolvedValue(FAKE_SESSION_A),
      logoutApi: (opts: Parameters<typeof logoutSession>[0]) =>
        logoutSession({ ...opts, fetchImpl: pendingLogoutFetch }),
      signOutGoogleAccount: jest.fn().mockResolvedValue(undefined),
    };

    const { rerender } = await render(<StrugoApp {...renderProps} />);

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // Trigger sign-out; local storage wipe is still pending (isSigningOut === true).
    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));
    expect(screen.getByTestId('logout-button')).toHaveTextContent('Keluar...');

    // Phase 1: Share arriving during pre-transition local wipe is ignored silently.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(preTransitionUri),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(<StrugoApp {...renderProps} />);

    expect(cleanupCachedImage).toHaveBeenCalledWith(preTransitionUri);
    expect(extractTextMock).not.toHaveBeenCalled();

    // Clear the first share intent and complete the local wipe while server logout stays pending.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(<StrugoApp {...renderProps} />);

    await act(async () => {
      resolveClearStorage?.(true);
    });

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });
    expect(pendingLogoutFetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('receipt-auth-required')).toBeNull();

    // Phase 2: Share arriving on LoginScreen while DELETE /v1/auth/session is still pending
    // MUST display the normal signed-out re-share notice instead of suppressing it.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(postTransitionUri),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(<StrugoApp {...renderProps} />);

    await waitFor(() => {
      expect(screen.getByTestId('receipt-auth-required')).toBeTruthy();
    });
    expect(screen.getByTestId('auth-required-message')).toHaveTextContent(
      'Masuk dulu untuk menyimpan struk. Setelah masuk, bagikan ulang struk ini ke Strugo.'
    );
    expect(cleanupCachedImage).toHaveBeenCalledWith(postTransitionUri);
    expect(extractTextMock).not.toHaveBeenCalled();

    // Resolving the background server logout afterwards keeps the notice visible.
    await act(async () => {
      resolveServerLogout?.({
        status: 204,
        ok: true,
        text: jest.fn(),
        json: jest.fn(),
      } as unknown as Response);
    });

    expect(screen.getByTestId('receipt-auth-required')).toBeTruthy();
  });

  it('shows a warning banner with a retry button on LoginScreen when local clearSession fails on logout, and dismisses it once retry succeeds', async () => {
    const clearStoredSession = jest
      .fn<Promise<boolean>, []>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const logoutFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue({
        status: 204,
        ok: true,
        text: jest.fn(),
        json: jest.fn(),
      } as unknown as Response);

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        logoutApi={(opts) =>
          logoutSession({ ...opts, fetchImpl: logoutFetchMock })
        }
        signOutGoogleAccount={jest.fn().mockResolvedValue(undefined)}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(
        screen.getByTestId('login-clear-storage-warning-banner')
      ).toBeTruthy();
    });

    // Server revocation still ran despite local storage clear failure.
    expect(logoutFetchMock).toHaveBeenCalledTimes(1);
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('clear-storage-retry-button')).toHaveTextContent(
      'Coba lagi'
    );

    // First retry fails again -> warning remains visible.
    await fireEvent.press(screen.getByTestId('clear-storage-retry-button'));
    await waitFor(() => {
      expect(clearStoredSession).toHaveBeenCalledTimes(2);
    });
    expect(
      screen.getByTestId('login-clear-storage-warning-banner')
    ).toBeTruthy();

    // Second retry succeeds -> warning banner is dismissed.
    await fireEvent.press(screen.getByTestId('clear-storage-retry-button'));
    await waitFor(() => {
      expect(
        screen.queryByTestId('login-clear-storage-warning-banner')
      ).toBeNull();
    });
    expect(clearStoredSession).toHaveBeenCalledTimes(3);
  });

  it('bounds waiting on a hung GoogleSignin.signOut() with a timeout so the next login proceeds instead of hanging forever', async () => {
    const hungGoogleSignOut = jest.fn(() => new Promise<void>(() => {}));
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success' as const,
      idToken: FAKE_GOOGLE_ID_TOKEN_B,
    });
    const loginFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION_B));

    await render(
      <StrugoApp
        clearStoredSession={jest.fn().mockResolvedValue(true)}
        getNowMs={() => FIXED_NOW_MS}
        googleSignOutWaitTimeoutMs={30}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION_A)}
        loginApi={(opts) =>
          loginWithGoogle({ ...opts, fetchImpl: loginFetchMock })
        }
        logoutApi={jest.fn().mockResolvedValue({ kind: 'logged_out' })}
        saveStoredSession={jest.fn().mockResolvedValue(undefined)}
        signInGoogleAccount={signInGoogleAccount}
        signOutGoogleAccount={hungGoogleSignOut}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });
    expect(hungGoogleSignOut).toHaveBeenCalledTimes(1);

    // Start login while GoogleSignin.signOut() never resolves.
    await fireEvent.press(screen.getByTestId('google-sign-in-button'));
    expect(signInGoogleAccount).not.toHaveBeenCalled();

    // Once the wait timeout elapses, signInGoogleAccount proceeds and login completes.
    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(signInGoogleAccount).toHaveBeenCalledTimes(1);
  });
});
