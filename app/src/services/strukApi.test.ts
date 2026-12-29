import {
  KNOWN_API_ERROR_CODES,
  submitReceiptText,
  type ExpenseRecord,
  type FetchLike,
  type SubmitReceiptPayload,
} from './strukApi';

const SAMPLE_PAYLOAD: SubmitReceiptPayload = {
  request_id: '7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10',
  text: 'PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000',
  today: '2026-12-28',
  allow_duplicate: false,
};

const SAMPLE_EXPENSE: ExpenseRecord = {
  id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
  amount: 25000,
  merchant: 'WARUNG BU SARI',
  spent_on: '2026-12-28',
  source: 'receipt',
  created_at: '2026-12-28T05:15:30Z',
};

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('submitReceiptText (POST /v1/receipts)', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('matches the exact 8 documented error codes in docs/api.md', () => {
    expect(Array.from(KNOWN_API_ERROR_CODES).sort()).toEqual([
      'amount_not_found',
      'google_login_failed',
      'invalid_session',
      'method_not_allowed',
      'not_found',
      'possible_duplicate',
      'server_error',
      'validation_error',
    ]);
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
    expect(url).toBe('http://10.0.2.2:8000/v1/receipts');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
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

  it('counts merchant length by Unicode code points: accepts 99 ASCII + 1 emoji (100 chars, 101 UTF-16 units)', async () => {
    const emoji = '🍜';
    expect(emoji.length).toBe(2);
    const merchant100CodePoints = `${'A'.repeat(99)}${emoji}`;
    expect(merchant100CodePoints.length).toBe(101);
    expect(Array.from(merchant100CodePoints)).toHaveLength(100);

    const expenseWithEmoji: ExpenseRecord = {
      ...SAMPLE_EXPENSE,
      merchant: merchant100CodePoints,
    };
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, expenseWithEmoji));

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'saved',
      expense: expenseWithEmoji,
    });
  });

  it('rejects merchant with 100 ASCII + 1 emoji (101 Unicode code points)', async () => {
    const emoji = '🍜';
    const merchant101CodePoints = `${'A'.repeat(100)}${emoji}`;
    expect(Array.from(merchant101CodePoints)).toHaveLength(101);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(201, {
          ...SAMPLE_EXPENSE,
          merchant: merchant101CodePoints,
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
      status: 201,
      message:
        'Balasan server tidak dapat dibaca. Pengeluaran mungkin sudah tersimpan. Coba lagi untuk memastikan.',
      retryable: true,
    });
  });

  it.each([
    ['whitespace id', { ...SAMPLE_EXPENSE, id: '   ' }],
    ['zero amount', { ...SAMPLE_EXPENSE, amount: 0 }],
    ['negative amount', { ...SAMPLE_EXPENSE, amount: -500 }],
    ['float amount', { ...SAMPLE_EXPENSE, amount: 25000.5 }],
    ['amount above max', { ...SAMPLE_EXPENSE, amount: 1_000_000_001 }],
    ['impossible calendar date', { ...SAMPLE_EXPENSE, spent_on: '2026-02-31' }],
    ['invalid month date', { ...SAMPLE_EXPENSE, spent_on: '2026-13-01' }],
    ['invalid source', { ...SAMPLE_EXPENSE, source: 'struk' }],
    ['blank non-null merchant', { ...SAMPLE_EXPENSE, merchant: '   ' }],
    [
      'merchant over 100 chars',
      { ...SAMPLE_EXPENSE, merchant: 'M'.repeat(101) },
    ],
    ['blank created_at', { ...SAMPLE_EXPENSE, created_at: '  ' }],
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
      message:
        'Balasan server tidak dapat dibaca. Pengeluaran mungkin sudah tersimpan. Coba lagi untuk memastikan.',
      retryable: true,
    });
  });

  it('rejects invalid 409 duplicate expense payloads instead of trusting malformed data', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: {
            ...SAMPLE_EXPENSE,
            amount: 0,
            spent_on: '2026-02-31',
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
      message:
        'Terjadi gangguan pada server. Pengeluaran mungkin sudah tersimpan atau belum. Coba lagi untuk memastikan.',
      retryable: true,
    });
  });

  it('handles 409 possible_duplicate with a valid existing expense record', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: SAMPLE_EXPENSE,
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

  it('handles 422 amount_not_found as manual_fallback', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            code: 'amount_not_found',
            message: 'Nominal tidak terbaca. Isi sendiri, ya.',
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
      code: 'amount_not_found',
      message: 'Nominal tidak terbaca. Isi sendiri, ya.',
    });
  });

  it('handles 422 validation_error on text as manual_fallback', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: {
              text: 'Teks struk tidak boleh kosong.',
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
      code: 'validation_error',
      message: 'Teks struk tidak boleh kosong.',
    });
  });

  it('returns non-retryable validation_error for 422 on fields other than text', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: {
              today: 'Format tanggal tidak valid.',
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
      code: 'validation_error',
      message: 'Format tanggal tidak valid.',
      retryable: false,
    });
  });

  it('ignores raw server message and uses a neutral Indonesian fallback when error.code is unknown', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(500, {
          error: {
            code: 'undocumented_internal_fault',
            message: 'RAW INTERNAL STACK TRACE OR UNTRUSTED TEXT',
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
      message:
        'Terjadi gangguan pada server. Pengeluaran mungkin sudah tersimpan atau belum. Coba lagi untuk memastikan.',
      retryable: true,
    });
    expect(result.kind === 'server_error' ? result.message : '').not.toContain(
      'RAW INTERNAL'
    );
  });

  it('handles 401 invalid_session as session_expired', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            code: 'invalid_session',
            message: 'Sesi sudah berakhir. Masuk kembali.',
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

  it('handles 500 server_error as retryable server_error', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(500, {
          error: {
            code: 'server_error',
            message: 'Server sedang bermasalah. Coba lagi.',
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
      code: 'server_error',
      message: 'Server sedang bermasalah. Coba lagi.',
      retryable: true,
    });
  });

  it('handles offline network failures with neutral uncertain Indonesian copy', async () => {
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
      expect(result.message).toMatch(/Koneksi terputus/i);
      expect(result.message).toContain('mungkin sudah tersimpan atau belum');
    }
  });

  it('handles non-JSON responses safely as retryable server_error', async () => {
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
      message:
        'Terjadi gangguan pada server. Pengeluaran mungkin sudah tersimpan atau belum. Coba lagi untuk memastikan.',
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

  it('rejects redirected responses on POST /v1/receipts as non-retryable server_error', async () => {
    const redirectedResponse = {
      status: 201,
      ok: true,
      redirected: true,
      text: jest.fn().mockResolvedValue(JSON.stringify(SAMPLE_EXPENSE)),
      json: jest.fn().mockResolvedValue(SAMPLE_EXPENSE),
    } as unknown as Response;

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(redirectedResponse);

    const result = await submitReceiptText({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 201,
      message:
        'Permintaan tidak dapat diproses. Coba bagikan ulang struk atau isi manual.',
      retryable: false,
    });
    expect(redirectedResponse.text).not.toHaveBeenCalled();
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
