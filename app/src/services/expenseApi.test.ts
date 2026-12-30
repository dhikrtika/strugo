import {
  createManualExpense,
  type CreateManualExpensePayload,
  type FetchLike,
  type ManualExpenseRecord,
} from './expenseApi';

const SAMPLE_PAYLOAD: CreateManualExpensePayload = {
  request_id: 'c48e2a19-73d6-4b05-9f8c-1e6a0d5b3f72',
  amount: 15000,
  merchant: 'Fotokopi Kampus',
  spent_on: '2026-12-28',
};

const SAMPLE_MANUAL_EXPENSE: ManualExpenseRecord = {
  id: 'b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24',
  amount: 15000,
  merchant: 'Fotokopi Kampus',
  spent_on: '2026-12-28',
  source: 'manual',
  created_at: '2026-12-28T06:02:10Z',
};

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('createManualExpense (POST /v1/expenses)', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('sends the exact docs/api.md JSON contract, logs nothing, and returns saved on 201', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAMPLE_MANUAL_EXPENSE));

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const result = await createManualExpense({
      apiUrl: 'http://10.0.2.2:8000/',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://10.0.2.2:8000/v1/expenses');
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
      expense: SAMPLE_MANUAL_EXPENSE,
    });

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('accepts a 201 merchant with 99 ASCII characters plus 1 emoji (100 Unicode code points)', async () => {
    const emoji = '🍜';
    const merchant100 = `${'A'.repeat(99)}${emoji}`;
    expect(merchant100.length).toBe(101);
    expect(Array.from(merchant100)).toHaveLength(100);

    const validExpense: ManualExpenseRecord = {
      ...SAMPLE_MANUAL_EXPENSE,
      merchant: merchant100,
    };
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, validExpense));

    const result = await createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'saved',
      expense: validExpense,
    });
  });

  it.each([
    ['blank id', { ...SAMPLE_MANUAL_EXPENSE, id: '   ' }],
    ['non-UUID id', { ...SAMPLE_MANUAL_EXPENSE, id: 'expense-123' }],
    ['zero amount', { ...SAMPLE_MANUAL_EXPENSE, amount: 0 }],
    ['negative amount', { ...SAMPLE_MANUAL_EXPENSE, amount: -1000 }],
    ['float amount', { ...SAMPLE_MANUAL_EXPENSE, amount: 15000.5 }],
    ['amount above max', { ...SAMPLE_MANUAL_EXPENSE, amount: 1_000_000_001 }],
    [
      'impossible calendar spent_on',
      { ...SAMPLE_MANUAL_EXPENSE, spent_on: '2026-02-31' },
    ],
    [
      'invalid month spent_on',
      { ...SAMPLE_MANUAL_EXPENSE, spent_on: '2026-13-01' },
    ],
    ['null merchant', { ...SAMPLE_MANUAL_EXPENSE, merchant: null }],
    ['blank merchant', { ...SAMPLE_MANUAL_EXPENSE, merchant: '   ' }],
    [
      'merchant over 100 Unicode code points',
      { ...SAMPLE_MANUAL_EXPENSE, merchant: `${'A'.repeat(100)}🍜` },
    ],
    ['receipt source on manual endpoint', { ...SAMPLE_MANUAL_EXPENSE, source: 'receipt' }],
    ['invalid source', { ...SAMPLE_MANUAL_EXPENSE, source: 'cash' }],
    ['blank created_at', { ...SAMPLE_MANUAL_EXPENSE, created_at: '  ' }],
    [
      'timezone-less created_at',
      { ...SAMPLE_MANUAL_EXPENSE, created_at: '2026-12-28T06:02:10' },
    ],
    [
      'impossible calendar created_at',
      { ...SAMPLE_MANUAL_EXPENSE, created_at: '2026-02-31T06:02:10Z' },
    ],
    [
      'non-ISO created_at',
      { ...SAMPLE_MANUAL_EXPENSE, created_at: '28 Des 2026' },
    ],
    [
      'non-UTC offset created_at (+08:00)',
      { ...SAMPLE_MANUAL_EXPENSE, created_at: '2026-12-28T12:14:00+08:00' },
    ],
    [
      'non-UTC offset created_at (-05:00)',
      { ...SAMPLE_MANUAL_EXPENSE, created_at: '2026-12-28T01:02:10-05:00' },
    ],
  ])(
    'rejects malformed 201 manual expense response (%s) with neutral uncertain copy',
    async (_label, badExpense) => {
      const fetchMock = jest
        .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
        .mockResolvedValue(createJsonResponse(201, badExpense));

      const result = await createManualExpense({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: 'sample-session-token',
        payload: SAMPLE_PAYLOAD,
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({
        kind: 'server_error',
        status: 201,
        message:
          'Balasan server tidak dapat dibaca. Pengeluaran mungkin sudah tersimpan. Coba simpan lagi untuk memastikan.',
        retryable: true,
      });
    }
  );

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

    const result = await createManualExpense({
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

  it('handles 422 validation_error and preserves recognized field-level errors', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: {
              amount: 'Nominal harus lebih dari 0.',
              merchant: 'Nama toko wajib diisi.',
              spent_on: 'Tanggal tidak valid.',
              request_id: 'Format request_id tidak valid.',
              ignored_unknown_field: 'Should not leak',
            },
          },
        })
      );

    const result = await createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'validation_error',
      status: 422,
      code: 'validation_error',
      message: 'Ada isian yang perlu diperbaiki.',
      fieldErrors: {
        amount: 'Nominal harus lebih dari 0.',
        merchant: 'Nama toko wajib diisi.',
        spent_on: 'Tanggal tidak valid.',
        request_id: 'Format request_id tidak valid.',
      },
    });
  });

  it('ignores raw server message and falls back to generic Indonesian copy when error code is unknown', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(500, {
          error: {
            code: 'unexpected_db_fault',
            message: 'SQLITE_BUSY stack trace',
          },
        })
      );

    const result = await createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 500,
      message:
        'Terjadi gangguan pada server. Pengeluaran mungkin sudah tersimpan atau belum. Coba simpan lagi untuk memastikan.',
      retryable: true,
    });
    expect(result.kind === 'server_error' ? result.message : '').not.toContain(
      'SQLITE_BUSY'
    );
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

    const result = await createManualExpense({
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

  it('handles network failure with honest neutral uncertain Indonesian copy', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValue(new TypeError('Network request failed'));

    const result = await createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result.kind).toBe('network_error');
    if (result.kind === 'network_error') {
      expect(result.message).toContain('mungkin sudah tersimpan atau belum');
      expect(result.message).not.toContain('pasti belum tersimpan');
    }
  });

  it('aborts a stalled fetch on timeout with neutral uncertain Indonesian copy', async () => {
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

    const pending = createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
      timeoutMs: 2000,
    });

    jest.advanceTimersByTime(2000);
    const result = await pending;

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

    const pending = createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
      timeoutMs: 2000,
    });

    await Promise.resolve();
    jest.advanceTimersByTime(2000);
    const result = await pending;

    expect(result.kind).toBe('timeout');
    if (result.kind === 'timeout') {
      expect(result.message).toContain('mungkin sudah tersimpan atau belum');
    }
  });

  it('rejects redirected responses before reading body', async () => {
    const redirectedResponse = {
      status: 201,
      ok: true,
      redirected: true,
      text: jest.fn().mockResolvedValue(JSON.stringify(SAMPLE_MANUAL_EXPENSE)),
      json: jest.fn().mockResolvedValue(SAMPLE_MANUAL_EXPENSE),
    } as unknown as Response;

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(redirectedResponse);

    const result = await createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
    });

    expect(result).toEqual({
      kind: 'server_error',
      status: 201,
      message:
        'Permintaan tidak dapat diproses. Periksa kembali isian atau coba lagi.',
      retryable: false,
    });
    expect(redirectedResponse.text).not.toHaveBeenCalled();
  });

  it('returns aborted when caller signal cancels the request', async () => {
    const controller = new AbortController();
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

    const pending = createManualExpense({
      apiUrl: 'http://10.0.2.2:8000',
      authToken: 'sample-session-token',
      payload: SAMPLE_PAYLOAD,
      fetchImpl: fetchMock,
      signal: controller.signal,
    });

    controller.abort();
    await expect(pending).resolves.toEqual({ kind: 'aborted' });
  });
});
