import {
  submitStrukText,
  type FetchLike,
  type Pengeluaran,
  type SubmitStrukPayload,
} from './strukApi';

const SAMPLE_PAYLOAD: SubmitStrukPayload = {
  id_permintaan: '7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10',
  teks: 'PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000',
  tanggal_hari_ini: '2026-12-28',
  simpan_walau_mirip: false,
};

const SAMPLE_PENGELUARAN: Pengeluaran = {
  id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
  nominal: 25000,
  merchant: 'WARUNG BU SARI',
  tanggal: '2026-12-28',
  sumber: 'struk',
  dibuat_pada: '2026-12-28T05:15:30Z',
};

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('submitStrukText (POST /v1/struk)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('mengirim payload sesuai kontrak docs/api.md dan mengembalikan saved pada 201', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAMPLE_PENGELUARAN));

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000/',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://10.0.2.2:8000/v1/struk');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: 'Bearer contoh-token-sesi-acak',
    });
    expect(JSON.parse(String(init?.body))).toEqual(SAMPLE_PAYLOAD);

    expect(result).toEqual({
      kind: 'saved',
      pengeluaran: SAMPLE_PENGELUARAN,
    });

    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('menerima merchant bernilai null pada balasan 201', async () => {
    const withoutMerchant: Pengeluaran = {
      ...SAMPLE_PENGELUARAN,
      merchant: null,
    };
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, withoutMerchant));

    const result = await submitStrukText({
      apiUrl: 'https://api.strugo.example',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'saved',
      pengeluaran: withoutMerchant,
    });
  });

  it('menangani 409 mungkin_dobel beserta pengeluaran yang sudah tercatat', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(409, {
          error: {
            kode: 'mungkin_dobel',
            pesan: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          pengeluaran: SAMPLE_PENGELUARAN,
        })
      );

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'duplicate',
      pesan: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
      pengeluaran: SAMPLE_PENGELUARAN,
    });
  });

  it('menangani 422 nominal_tidak_terbaca dengan manual_fallback', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            kode: 'nominal_tidak_terbaca',
            pesan: 'Nominal tidak terbaca. Isi sendiri, ya.',
          },
        })
      );

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'manual_fallback',
      kode: 'nominal_tidak_terbaca',
      pesan: 'Nominal tidak terbaca. Isi sendiri, ya.',
    });
  });

  it('menangani 422 isian_tidak_valid pada kolom teks dengan manual_fallback', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            kode: 'isian_tidak_valid',
            pesan: 'Ada isian yang perlu diperbaiki.',
            isian: {
              teks: 'Teks struk tidak boleh kosong.',
            },
          },
        })
      );

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'manual_fallback',
      kode: 'isian_tidak_valid',
      pesan: 'Teks struk tidak boleh kosong.',
    });
  });

  it('menangani 401 sesi_tidak_berlaku dengan session_expired', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            kode: 'sesi_tidak_berlaku',
            pesan: 'Sesi sudah berakhir. Masuk kembali.',
          },
        })
      );

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'token-kedaluwarsa',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'session_expired',
      pesan: 'Sesi sudah berakhir. Masuk kembali.',
    });
  });

  it('menangani 500 kesalahan_server dengan server_error', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(500, {
          error: {
            kode: 'kesalahan_server',
            pesan: 'Server sedang bermasalah. Coba lagi.',
          },
        })
      );

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 500,
      kode: 'kesalahan_server',
      pesan: 'Server sedang bermasalah. Coba lagi.',
    });
  });

  it('menangani error jaringan (offline) dengan pesan bahasa Indonesia yang jelas', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValue(new TypeError('Network request failed'));

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result.kind).toBe('network_error');
    if (result.kind === 'network_error') {
      expect(result.pesan).toMatch(/koneksi internet|server tidak terjangkau/i);
    }
  });

  it('menangani balasan non-JSON tanpa crash dan mengembalikan server_error', async () => {
    const nonJsonResponse = {
      status: 502,
      ok: false,
      json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
    } as unknown as Response;

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(nonJsonResponse);

    const result = await submitStrukText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'contoh-token-sesi-acak',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 502,
      pesan: 'Terjadi kesalahan saat mengirim struk. Coba lagi beberapa saat.',
    });
  });
});
