import { loginWithGoogle, logoutSession } from './authApi';
import { type FetchLike } from './apiErrors';

const FAKE_API_URL = 'http://10.0.2.2:8000/';
const FAKE_GOOGLE_ID_TOKEN = 'sample-google-id-token';
const FAKE_SESSION_TOKEN = 'sample-random-session-token';
const FAKE_EXPIRY = '2027-01-27T05:00:00Z';
const FIXED_NOW_MS = Date.parse('2026-12-28T05:00:00Z');

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function createNonJsonResponse(status: number): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: jest.fn().mockResolvedValue('<html>Bad Gateway</html>'),
    json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token')),
  } as unknown as Response;
}

function createStalledBodyResponse(status: number): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: jest.fn(() => new Promise<string>(() => {})),
    json: jest.fn(() => new Promise<unknown>(() => {})),
  } as unknown as Response;
}

function createAbortablePendingFetch(): jest.Mock<
  ReturnType<FetchLike>,
  Parameters<FetchLike>
> {
  return jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('AbortError'));
        });
      })
  );
}

describe('authApi', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('loginWithGoogle (POST /v1/auth/google)', () => {
    it('sends id_token without Authorization header and maps 200 OK', async () => {
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(
          createJsonResponse(200, {
            token: FAKE_SESSION_TOKEN,
            kedaluwarsa_pada: FAKE_EXPIRY,
            unknown_extra_field: 'ignored',
          })
        );

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
        getNowMs: () => FIXED_NOW_MS,
      });

      expect(result).toEqual({
        kind: 'success',
        session: {
          token: FAKE_SESSION_TOKEN,
          kedaluwarsa_pada: FAKE_EXPIRY,
        },
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://10.0.2.2:8000/v1/auth/google');
      expect(init?.method).toBe('POST');
      expect(init?.headers).toEqual({
        Accept: 'application/json',
        'Content-Type': 'application/json',
      });
      expect(JSON.parse(String(init?.body))).toEqual({
        id_token: FAKE_GOOGLE_ID_TOKEN,
      });

      expect(logSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('rejects 200 responses with invalid or timezone-less kedaluwarsa_pada', async () => {
      const invalidExpiries = [
        '2026-02-31T00:00:00Z',
        '2026-13-01T00:00:00Z',
        '2027-01-01T00:00:00',
      ];

      for (const expiry of invalidExpiries) {
        const fetchMock = jest
          .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
          .mockResolvedValue(
            createJsonResponse(200, {
              token: FAKE_SESSION_TOKEN,
              kedaluwarsa_pada: expiry,
            })
          );

        const result = await loginWithGoogle({
          apiUrl: FAKE_API_URL,
          idToken: FAKE_GOOGLE_ID_TOKEN,
          fetchImpl: fetchMock,
          getNowMs: () => FIXED_NOW_MS,
        });

        expect(result.kind).toBe('server_error');
      }
    });

    it('rejects 200 responses whose kedaluwarsa_pada is already expired or equal to now', async () => {
      for (const expiry of ['2026-12-28T05:00:00Z', '2026-12-27T05:00:00Z']) {
        const fetchMock = jest
          .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
          .mockResolvedValue(
            createJsonResponse(200, {
              token: FAKE_SESSION_TOKEN,
              kedaluwarsa_pada: expiry,
            })
          );

        const result = await loginWithGoogle({
          apiUrl: FAKE_API_URL,
          idToken: FAKE_GOOGLE_ID_TOKEN,
          fetchImpl: fetchMock,
          getNowMs: () => FIXED_NOW_MS,
        });

        expect(result.kind).toBe('server_error');
      }
    });

    it('maps 401 login_google_gagal and displays the server message', async () => {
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

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({
        kind: 'auth_failed',
        code: 'login_google_gagal',
        message: 'Token Google tidak valid atau kedaluwarsa.',
      });
    });

    it('maps 422 isian_tidak_valid', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(
          createJsonResponse(422, {
            error: {
              kode: 'isian_tidak_valid',
              pesan: 'Token Google wajib diisi.',
            },
          })
        );

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({
        kind: 'validation_error',
        code: 'isian_tidak_valid',
        message: 'Token Google wajib diisi.',
      });
    });

    it('rejects blank id_token locally without calling fetch', async () => {
      const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: '   ',
        fetchImpl: fetchMock,
      });

      expect(result.kind).toBe('validation_error');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('maps 500 kesalahan_server', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(
          createJsonResponse(500, {
            error: {
              kode: 'kesalahan_server',
              pesan: 'Layanan Google sedang tidak dapat dihubungi.',
            },
          })
        );

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({
        kind: 'server_error',
        status: 500,
        code: 'kesalahan_server',
        message: 'Layanan Google sedang tidak dapat dihubungi.',
      });
    });

    it('ignores raw server pesan when error kode is unrecognized', async () => {
      const rawMessage = 'Internal traceback leak: psycopg2 error';
      const cases = [
        { status: 401, expectedKind: 'auth_failed' },
        { status: 422, expectedKind: 'validation_error' },
        { status: 500, expectedKind: 'server_error' },
      ] as const;

      for (const { status, expectedKind } of cases) {
        const fetchMock = jest
          .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
          .mockResolvedValue(
            createJsonResponse(status, {
              error: {
                kode: 'undocumented_internal_error',
                pesan: rawMessage,
              },
            })
          );

        const result = await loginWithGoogle({
          apiUrl: FAKE_API_URL,
          idToken: FAKE_GOOGLE_ID_TOKEN,
          fetchImpl: fetchMock,
        });

        expect(result.kind).toBe(expectedKind);
        if (
          result.kind === 'auth_failed' ||
          result.kind === 'validation_error' ||
          result.kind === 'server_error'
        ) {
          expect(result.message).not.toContain(rawMessage);
        }
      }
    });

    it('handles non-JSON responses with a safe Indonesian fallback message', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(createNonJsonResponse(502));

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result.kind).toBe('server_error');
      if (result.kind === 'server_error') {
        expect(result.status).toBe(502);
        expect(result.message).not.toContain(FAKE_GOOGLE_ID_TOKEN);
      }
    });

    it('handles offline network errors', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockRejectedValue(new TypeError('Network request failed'));

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result.kind).toBe('network_error');
      if (result.kind === 'network_error') {
        expect(result.message).toMatch(
          /koneksi internet|server tidak terjangkau/i
        );
      }
    });

    it('aborts a stalled fetch on timeout and returns a timeout result', async () => {
      const fetchMock = createAbortablePendingFetch();

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
        timeoutMs: 25,
      });

      expect(result.kind).toBe('timeout');
      if (result.kind === 'timeout') {
        expect(result.message).toMatch(/Waktu tunggu server habis/i);
      }
      expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    });

    it('aborts a stalled response body read on timeout', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(createStalledBodyResponse(200));

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
        timeoutMs: 25,
      });

      expect(result.kind).toBe('timeout');
      if (result.kind === 'timeout') {
        expect(result.message).toMatch(/Waktu tunggu server habis/i);
      }
    });

    it('honors external AbortSignal and returns aborted', async () => {
      const fetchMock = createAbortablePendingFetch();
      const controller = new AbortController();

      const pending = loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
        timeoutMs: 5000,
        signal: controller.signal,
      });

      controller.abort();
      await expect(pending).resolves.toEqual({ kind: 'aborted' });
    });
  });

  describe('logoutSession (DELETE /v1/auth/session)', () => {
    it('sends DELETE with Authorization header and no body and maps 204', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue({
          status: 204,
          ok: true,
          text: jest.fn(),
          json: jest.fn(),
        } as unknown as Response);

      const result = await logoutSession({
        apiUrl: FAKE_API_URL,
        token: FAKE_SESSION_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({ kind: 'logged_out' });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://10.0.2.2:8000/v1/auth/session');
      expect(init?.method).toBe('DELETE');
      expect(init?.body).toBeUndefined();
      expect(init?.headers).toEqual({
        Accept: 'application/json',
        Authorization: `Bearer ${FAKE_SESSION_TOKEN}`,
      });
    });

    it('maps 401 when the session is already invalid on the server', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(
          createJsonResponse(401, {
            error: {
              kode: 'sesi_tidak_berlaku',
              pesan: 'Sesi sudah berakhir.',
            },
          })
        );

      const result = await logoutSession({
        apiUrl: FAKE_API_URL,
        token: FAKE_SESSION_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({
        kind: 'session_invalid',
        code: 'sesi_tidak_berlaku',
        message: 'Sesi sudah berakhir.',
      });
    });

    it('ignores raw server pesan on logout when error kode is unrecognized', async () => {
      const rawMessage = 'Raw upstream proxy details';
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(
          createJsonResponse(500, {
            error: {
              kode: 'unknown_logout_code',
              pesan: rawMessage,
            },
          })
        );

      const result = await logoutSession({
        apiUrl: FAKE_API_URL,
        token: FAKE_SESSION_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result.kind).toBe('server_error');
      if (result.kind === 'server_error') {
        expect(result.code).toBeUndefined();
        expect(result.message).not.toContain(rawMessage);
      }
    });

    it('maps offline network errors on logout', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockRejectedValue(new TypeError('Network request failed'));

      const result = await logoutSession({
        apiUrl: FAKE_API_URL,
        token: FAKE_SESSION_TOKEN,
        fetchImpl: fetchMock,
      });

      expect(result.kind).toBe('network_error');
    });

    it('aborts a stalled logout fetch on timeout', async () => {
      const fetchMock = createAbortablePendingFetch();

      const result = await logoutSession({
        apiUrl: FAKE_API_URL,
        token: FAKE_SESSION_TOKEN,
        fetchImpl: fetchMock,
        timeoutMs: 25,
      });

      expect(result.kind).toBe('timeout');
      expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    });

    it('aborts a stalled non-204 logout response body read on timeout', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(createStalledBodyResponse(500));

      const result = await logoutSession({
        apiUrl: FAKE_API_URL,
        token: FAKE_SESSION_TOKEN,
        fetchImpl: fetchMock,
        timeoutMs: 25,
      });

      expect(result.kind).toBe('timeout');
    });

    it('honors external AbortSignal on logout and returns aborted', async () => {
      const fetchMock = createAbortablePendingFetch();
      const controller = new AbortController();

      const pending = logoutSession({
        apiUrl: FAKE_API_URL,
        token: FAKE_SESSION_TOKEN,
        fetchImpl: fetchMock,
        timeoutMs: 5000,
        signal: controller.signal,
      });

      controller.abort();
      await expect(pending).resolves.toEqual({ kind: 'aborted' });
    });
  });
});
