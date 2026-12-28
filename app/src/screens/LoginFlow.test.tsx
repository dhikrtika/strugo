import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { type ShareIntent } from 'expo-share-intent';

import { StrugoApp } from '../../App';
import { SESSION_EXPIRED_BANNER_MESSAGE } from '../hooks/useAuthSession';
import { loginWithGoogle, logoutSession } from '../services/authApi';
import { type GoogleSignInResult } from '../services/googleAuth';
import { type AuthSession } from '../services/sessionStorage';
import { submitStrukText, type FetchLike } from '../services/strukApi';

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

const FAKE_API_URL = 'http://10.0.2.2:8000';
const FAKE_CLIENT_ID = '1234567890-contoh.apps.googleusercontent.com';
const FAKE_GOOGLE_ID_TOKEN = 'contoh-token-id-google';
const FAKE_SESSION: AuthSession = {
  token: 'contoh-token-sesi-acak',
  kedaluwarsa_pada: '2027-01-27T05:00:00Z',
};
const EXPIRED_SESSION: AuthSession = {
  token: 'contoh-token-sesi-lama',
  kedaluwarsa_pada: '2025-01-01T00:00:00Z',
};
const FIXED_NOW_MS = Date.parse('2026-12-28T05:00:00Z');

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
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

  it('memulihkan sesi tersimpan dari penyimpanan aman saat aplikasi dibuka ulang', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION);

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

  it('menghapus sesi kedaluwarsa saat startup dan membuka layar login dengan tenang', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(EXPIRED_SESSION);
    const clearStoredSession = jest.fn().mockResolvedValue(undefined);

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

  it('login Google berhasil menyimpan sesi di penyimpanan aman, masuk ke Home, dan tidak mencatat token ke log', async () => {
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
        idToken: FAKE_GOOGLE_ID_TOKEN,
      });

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION));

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
    expect(saveStoredSession).toHaveBeenCalledWith(FAKE_SESSION);

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('kembali diam tanpa banner error saat pengguna membatalkan Google Sign-In', async () => {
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

  it('menampilkan pesan error server di layar login saat balasan 401 login_google_gagal', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const saveStoredSession = jest.fn().mockResolvedValue(undefined);
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN,
    });
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            kode: 'login_google_gagal',
            pesan: 'Token Google tidak valid atau kedaluwarsa.',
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
      'Token Google tidak valid atau kedaluwarsa.'
    );
    expect(saveStoredSession).not.toHaveBeenCalled();
    expect(screen.queryByTestId('home-screen')).toBeNull();
  });

  it('menampilkan pesan error di layar login saat offline', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(null);
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: FAKE_GOOGLE_ID_TOKEN,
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

  it('mencegah ketukan ganda saat proses masuk sedang berlangsung dan menampilkan status Memproses masuk...', async () => {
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
      .mockResolvedValue(createJsonResponse(200, FAKE_SESSION));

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

    deferred.resolve?.({ kind: 'success', idToken: FAKE_GOOGLE_ID_TOKEN });

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
  });

  it('menampilkan pesan ramah saat EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID belum diatur', async () => {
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

  it('keluar memanggil DELETE /v1/auth/session, menghapus token lokal, dan kembali ke layar login', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION);
    const clearStoredSession = jest.fn().mockResolvedValue(undefined);
    const signOutGoogleAccount = jest.fn().mockResolvedValue(undefined);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue({
        status: 204,
        ok: true,
        json: jest.fn(),
      } as unknown as Response);

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        logoutApi={(opts) => logoutSession({ ...opts, fetchImpl: fetchMock })}
        signOutGoogleAccount={signOutGoogleAccount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });

    // Tapping Keluar shows confirmation sheet first.
    await fireEvent.press(screen.getByTestId('logout-button'));
    expect(screen.getByTestId('logout-confirm-sheet')).toBeTruthy();

    // Cancel keeps session intact.
    await fireEvent.press(screen.getByTestId('logout-cancel-button'));
    expect(screen.queryByTestId('logout-confirm-sheet')).toBeNull();
    expect(clearStoredSession).not.toHaveBeenCalled();

    // Confirming logout calls DELETE /v1/auth/session and wipes local storage.
    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${FAKE_API_URL}/v1/auth/session`);
    expect(init?.method).toBe('DELETE');
    expect(init?.headers).toEqual({
      Accept: 'application/json',
      Authorization: `Bearer ${FAKE_SESSION.token}`,
    });
    expect(signOutGoogleAccount).toHaveBeenCalledTimes(1);
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
  });

  it('tetap menghapus token lokal saat keluar meski offline', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION);
    const clearStoredSession = jest.fn().mockResolvedValue(undefined);
    const signOutGoogleAccount = jest.fn().mockResolvedValue(undefined);
    const offlineFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValue(new TypeError('Network request failed'));

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        logoutApi={(opts) =>
          logoutSession({ ...opts, fetchImpl: offlineFetch })
        }
        signOutGoogleAccount={signOutGoogleAccount}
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
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
  });

  it('tetap menghapus token lokal saat keluar meski server membalas 401', async () => {
    const clearStoredSession401 = jest.fn().mockResolvedValue(undefined);
    const fetch401 = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            kode: 'sesi_tidak_berlaku',
            pesan: 'Sesi sudah tidak berlaku.',
          },
        })
      );

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession401}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={jest.fn().mockResolvedValue(FAKE_SESSION)}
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

  it('menghapus token lokal dan kembali ke layar login dengan banner tenang saat menerima 401 sesi_tidak_berlaku', async () => {
    const loadStoredSession = jest.fn().mockResolvedValue(FAKE_SESSION);
    const clearStoredSession = jest.fn().mockResolvedValue(undefined);
    const extractTextMock = jest
      .fn()
      .mockResolvedValue('WARUNG BU SARI\nTotal Rp25.000');
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            kode: 'sesi_tidak_berlaku',
            pesan: 'Sesi sudah kedaluwarsa.',
          },
        })
      );

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: {
        type: 'media',
        text: null,
        webUrl: null,
        files: [
          {
            path: 'file:///cache/struk-palsu.jpg',
            mimeType: 'image/jpeg',
            fileName: 'struk-palsu.jpg',
            size: 12000,
            width: 1080,
            height: 1920,
            duration: null,
          },
        ],
      },
      resetShareIntent: jest.fn(),
      error: null,
    };

    await render(
      <StrugoApp
        clearStoredSession={clearStoredSession}
        extractText={extractTextMock}
        getNowMs={() => FIXED_NOW_MS}
        loadStoredSession={loadStoredSession}
        submitStruk={(opts) =>
          submitStrukText({ ...opts, fetchImpl: fetchMock })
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
});
