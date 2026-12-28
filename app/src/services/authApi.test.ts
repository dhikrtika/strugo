import { loginWithGoogle, logoutSession } from './authApi';
import { type FetchLike } from './strukApi';

const FAKE_API_URL = 'http://10.0.2.2:8000/';
const FAKE_GOOGLE_ID_TOKEN = 'contoh-token-id-google';
const FAKE_SESSION_TOKEN = 'contoh-token-sesi-acak';
const FAKE_EXPIRY = '2027-01-27T05:00:00Z';

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function createNonJsonResponse(status: number): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token')),
  } as unknown as Response;
}

describe('authApi', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('loginWithGoogle (POST /v1/auth/google)', () => {
    it('mengirim id_token tanpa header Authorization dan memetakan balasan 200 OK', async () => {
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
            kolom_tambahan: 'diabaikan',
          })
        );

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: FAKE_GOOGLE_ID_TOKEN,
        fetchImpl: fetchMock,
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

    it('memetakan 401 login_google_gagal dan menampilkan pesan server', async () => {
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
        kode: 'login_google_gagal',
        pesan: 'Token Google tidak valid atau kedaluwarsa.',
      });
    });

    it('memetakan 422 isian_tidak_valid', async () => {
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
        kode: 'isian_tidak_valid',
        pesan: 'Token Google wajib diisi.',
      });
    });

    it('menolak id_token kosong secara lokal tanpa memanggil fetch', async () => {
      const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();

      const result = await loginWithGoogle({
        apiUrl: FAKE_API_URL,
        idToken: '   ',
        fetchImpl: fetchMock,
      });

      expect(result.kind).toBe('validation_error');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('memetakan 500 kesalahan_server', async () => {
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
        kode: 'kesalahan_server',
        pesan: 'Layanan Google sedang tidak dapat dihubungi.',
      });
    });

    it('menangani balasan non-JSON dengan pesan bahasa Indonesia yang aman', async () => {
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
        expect(result.pesan).not.toContain(FAKE_GOOGLE_ID_TOKEN);
      }
    });

    it('menangani error jaringan saat offline', async () => {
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
        expect(result.pesan).toMatch(
          /koneksi internet|server tidak terjangkau/i
        );
      }
    });
  });

  describe('logoutSession (DELETE /v1/auth/session)', () => {
    it('mengirim DELETE dengan header Authorization tanpa body dan memetakan 204', async () => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue({
          status: 204,
          ok: true,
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

    it('memetakan 401 saat sesi sudah tidak berlaku di server', async () => {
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
        kode: 'sesi_tidak_berlaku',
        pesan: 'Sesi sudah berakhir.',
      });
    });

    it('memetakan error jaringan saat logout offline', async () => {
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
  });
});
