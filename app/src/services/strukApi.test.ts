import {
  submitReceiptText,
  type ExpenseRecord,
  type FetchLike,
  type SubmitReceiptPayload,
} from './strukApi';

const SAMPLE_PAYLOAD: SubmitReceiptPayload = {
  id_permintaan: '7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10',
  teks: 'PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000',
  tanggal_hari_ini: '2026-12-28',
  simpan_walau_mirip: false,
};

const SAMPLE_EXPENSE: ExpenseRecord = {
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
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('submitReceiptText (POST /v1/struk)', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('sends the exact docs/api.md JSON contract and returns saved on 201', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAMPLE_EXPENSE));

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000/',
      authToken: 'sample-session-token',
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
      Authorization: 'Bearer sample-session-token',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual(SAMPLE_PAYLOAD);

    expect(result).toEqual({
      kind: 'saved',
      expense: SAMPLE_EXPENSE,
    });

    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('accepts merchant null on 201 saved responses', async () => {
    const withoutMerchant: ExpenseRecord = {
      ...SAMPLE_EXPENSE,
      merchant: null,
    };
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, withoutMerchant));

    const result = await submitReceiptText({
      apiUrl: 'https://api.strugo.example',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'saved',
      expense: withoutMerchant,
    });
  });

  it.each([
    ['whitespace id', { ...SAMPLE_EXPENSE, id: '   ' }],
    ['zero nominal', { ...SAMPLE_EXPENSE, nominal: 0 }],
    ['negative nominal', { ...SAMPLE_EXPENSE, nominal: -500 }],
    ['float nominal', { ...SAMPLE_EXPENSE, nominal: 25000.5 }],
    ['nominal above max', { ...SAMPLE_EXPENSE, nominal: 1_000_000_001 }],
    ['impossible calendar date', { ...SAMPLE_EXPENSE, tanggal: '2026-02-31' }],
    ['invalid month date', { ...SAMPLE_EXPENSE, tanggal: '2026-13-01' }],
    ['blank non-null merchant', { ...SAMPLE_EXPENSE, merchant: '   ' }],
    [
      'merchant over 100 chars',
      { ...SAMPLE_EXPENSE, merchant: 'M'.repeat(101) },
    ],
    ['blank dibuat_pada', { ...SAMPLE_EXPENSE, dibuat_pada: '  ' }],
  ])('rejects invalid 201 expense payload (%s)', async (_label, badExpense) => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, badExpense));

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 201,
      message: 'Terjadi kesalahan saat mengirim struk. Coba lagi beberapa saat.',
      retryable: true,
    });
  });

  it('rejects invalid 409 duplicate expense payloads instead of trusting malformed data', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(409, {
          error: {
            kode: 'mungkin_dobel',
            pesan: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          pengeluaran: {
            ...SAMPLE_EXPENSE,
            nominal: 0,
            tanggal: '2026-02-31',
          },
        })
      );

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 409,
      message: 'Terjadi kesalahan saat mengirim struk. Coba lagi beberapa saat.',
      retryable: true,
    });
  });

  it('handles 409 mungkin_dobel with a valid existing expense record', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(409, {
          error: {
            kode: 'mungkin_dobel',
            pesan: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          pengeluaran: SAMPLE_EXPENSE,
        })
      );

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'duplicate',
      message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
      expense: SAMPLE_EXPENSE,
    });
  });

  it('handles 422 nominal_tidak_terbaca as manual_fallback', async () => {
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

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'manual_fallback',
      code: 'nominal_tidak_terbaca',
      message: 'Nominal tidak terbaca. Isi sendiri, ya.',
    });
  });

  it('handles 422 isian_tidak_valid on teks as manual_fallback', async () => {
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

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'manual_fallback',
      code: 'isian_tidak_valid',
      message: 'Teks struk tidak boleh kosong.',
    });
  });

  it('returns non-retryable validation_error for 422 on fields other than teks', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            kode: 'isian_tidak_valid',
            pesan: 'Ada isian yang perlu diperbaiki.',
            isian: {
              tanggal_hari_ini: 'Format tanggal tidak valid.',
            },
          },
        })
      );

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'validation_error',
      status: 422,
      code: 'isian_tidak_valid',
      message: 'Format tanggal tidak valid.',
      retryable: false,
    });
  });

  it('ignores raw server pesan and uses a generic Indonesian fallback when error.kode is unknown', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(500, {
          error: {
            kode: 'undocumented_internal_fault',
            pesan: 'RAW INTERNAL STACK TRACE OR UNTRUSTED TEXT',
          },
        })
      );

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 500,
      message: 'Terjadi kesalahan saat mengirim struk. Coba lagi beberapa saat.',
      retryable: true,
    });
    expect(result.kind === 'server_error' ? result.message : '').not.toContain(
      'RAW INTERNAL'
    );
  });

  it('handles 401 sesi_tidak_berlaku as session_expired', async () => {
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

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'expired-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'session_expired',
      message: 'Sesi sudah berakhir. Masuk kembali.',
    });
  });

  it('handles 500 kesalahan_server as retryable server_error', async () => {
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

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 500,
      code: 'kesalahan_server',
      message: 'Server sedang bermasalah. Coba lagi.',
      retryable: true,
    });
  });

  it('handles offline network failures with a clear Indonesian message', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValue(new TypeError('Network request failed'));

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result.kind).toBe('network_error');
    if (result.kind === 'network_error') {
      expect(result.message).toMatch(/koneksi internet|server tidak terjangkau/i);
    }
  });

  it('handles non-JSON responses safely as server_error', async () => {
    const nonJsonResponse = {
      status: 502,
      ok: false,
      text: jest.fn().mockResolvedValue('<html>Bad Gateway</html>'),
      json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
    } as unknown as Response;

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(nonJsonResponse);

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 502,
      message: 'Terjadi kesalahan saat mengirim struk. Coba lagi beberapa saat.',
      retryable: true,
    });
  });

  it('aborts a stalled fetch on timeout and returns a non-definitive Indonesian timeout message', async () => {
    jest.useFakeTimers();

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementation(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('AbortError'));
            });
          })
      );

    const pendingResult = submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
      timeoutMs: 2500,
    });

    jest.advanceTimersByTime(2500);
    const result = await pendingResult;

    expect(result.kind).toBe('timeout');
    if (result.kind === 'timeout') {
      expect(result.message).toContain('Waktu tunggu server habis');
      expect(result.message).toContain('mungkin sudah tersimpan atau belum');
    }
  });

  it('aborts a stalled response body read on timeout', async () => {
    jest.useFakeTimers();

    const stalledBodyResponse = {
      status: 201,
      ok: true,
      text: jest.fn().mockImplementation(() => new Promise<string>(() => {})),
      json: jest.fn().mockImplementation(() => new Promise<unknown>(() => {})),
    } as unknown as Response;

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(stalledBodyResponse);

    const pendingResult = submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
      timeoutMs: 2500,
    });

    await Promise.resolve();
    jest.advanceTimersByTime(2500);
    const result = await pendingResult;

    expect(result.kind).toBe('timeout');
    if (result.kind === 'timeout') {
      expect(result.message).toContain('mungkin sudah tersimpan atau belum');
    }
  });

  it('returns aborted when an external caller signal cancels the request', async () => {
    const externalController = new AbortController();
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementation(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('AbortError'));
            });
          })
      );

    const pendingResult = submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
      signal: externalController.signal,
    });

    externalController.abort();
    await expect(pendingResult).resolves.toEqual({ kind: 'aborted' });
  });
});
