import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { type ShareIntent } from 'expo-share-intent';
import { AppState, BackHandler, type AppStateStatus } from 'react-native';

import { StrugoApp } from '../../App';
import { useManualExpenseForm } from '../hooks/useManualExpenseForm';
import { ReceiptShareView } from './ReceiptShareView';
import {
  createManualExpense,
  type CreateManualExpensePayload,
  type FetchLike,
  type ManualExpenseRecord,
} from '../services/expenseApi';
import {
  createPendingManualExpenseStorage,
  derivePendingExpenseAccountKey,
  type PendingManualExpenseLoadResult,
  type PendingManualExpenseStorage,
} from '../services/pendingManualExpenseStorage';
import { type ReceiptCacheStorage } from '../services/receiptCache';
import {
  type SecureStoreAdapter,
  type SecureStoreWriteOptions,
} from '../services/sessionStorage';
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
    readonly size = 64000;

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

async function openManualForm(): Promise<void> {
  await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
  await screen.findByTestId('manual-expense-screen');
}

const FAKE_API_URL = 'http://10.0.2.2:8000';
const FAKE_TOKEN_A = 'sample-session-token-account-a';
const FAKE_TOKEN_B = 'sample-session-token-account-b';
const FAKE_REQUEST_ID_1 = 'c48e2a19-73d6-4b05-9f8c-1e6a0d5b3f72';
const FAKE_REQUEST_ID_2 = '9b1d4e70-2a3c-4f88-9c12-7e6d5c4b3a21';
const FAKE_IMAGE_URI =
  'file:///data/user/0/com.strugo.app/cache/fake-qris-receipt.jpg';
const FAKE_IMAGE_URI_2 =
  'file:///data/user/0/com.strugo.app/cache/fake-qris-receipt-2.jpg';

function createTestPendingStorage(): PendingManualExpenseStorage {
  let raw: string | null = null;
  const adapter: SecureStoreAdapter = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
    getItemAsync: async () => raw,
    setItemAsync: async (
      _key: string,
      value: string,
      _options?: SecureStoreWriteOptions
    ) => {
      raw = value;
    },
    deleteItemAsync: async () => {
      raw = null;
    },
  };
  return createPendingManualExpenseStorage(adapter);
}

const SAMPLE_SAVED_EXPENSE: ManualExpenseRecord = {
  id: 'b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24',
  amount: 25000,
  merchant: 'Fotokopi Kampus',
  spent_on: '2026-12-29',
  source: 'manual',
  created_at: '2026-12-29T06:02:10Z',
};

function createImageShareIntent(uri: string = FAKE_IMAGE_URI): ShareIntent {
  return {
    type: 'media',
    text: null,
    webUrl: null,
    files: [
      {
        path: uri,
        mimeType: 'image/jpeg',
        fileName: 'fake-qris-receipt.jpg',
        size: 64000,
        width: 1080,
        height: 1920,
        duration: null,
      },
    ],
  };
}

function createJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('Manual Expense Input Flow (Issue #12)', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = FAKE_API_URL;
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    }
  });

  it('defaults to today local date, switches via Hari ini and Kemarin chips, formats amount, and displays server 201 data on HomeScreen', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    // Server returns canonical values that prove UI renders from 201 response body, not raw form text.
    const serverReturnedExpense: ManualExpenseRecord = {
      id: 'b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24',
      amount: 25000,
      merchant: 'Fotokopi Kampus Pusat',
      spent_on: '2026-12-28',
      source: 'manual',
      created_at: '2026-12-29T06:02:10Z',
    };

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, serverReturnedExpense));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-manual-expense-fab')).toBeTruthy();
    });

    await openManualForm();

    expect(screen.queryByTestId('manual-expense-fallback-banner')).toBeNull();
    expect(screen.getByText('Nama toko')).toBeTruthy();
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '29 Des 2026'
    );

    // Quick chip Kemarin -> 2026-12-28, then Hari ini -> 2026-12-29, then back to Kemarin.
    await fireEvent.press(screen.getByTestId('manual-date-chip-yesterday'));
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-28'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '28 Des 2026'
    );

    await fireEvent.press(screen.getByTestId('manual-date-chip-today'));
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );

    await fireEvent.press(screen.getByTestId('manual-date-chip-yesterday'));
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-28'
    );

    // Tapping anywhere on the Nominal Pressable container focuses the TextInput.
    const amountInput = screen.getByTestId('manual-amount-input');
    const focusSpy = jest.fn();
    Object.defineProperty(amountInput, 'focus', {
      configurable: true,
      value: focusSpy,
    });
    await fireEvent.press(screen.getByTestId('manual-amount-pressable'));

    // Format amount 25000 -> 25.000.
    await fireEvent.changeText(amountInput, '25000');
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '25.000'
    );

    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      '  Fotokopi Kampus  '
    );

    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${FAKE_API_URL}/v1/expenses`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      request_id: FAKE_REQUEST_ID_1,
      amount: 25000,
      merchant: 'Fotokopi Kampus',
      spent_on: '2026-12-28',
    });

    // Displayed confirmation comes strictly from the 201 server response body.
    expect(screen.getByTestId('manual-saved-merchant')).toHaveTextContent(
      'Fotokopi Kampus Pusat'
    );
    expect(screen.getByTestId('manual-saved-amount')).toHaveTextContent(
      'Rp25.000'
    );
    expect(screen.getByTestId('manual-saved-date')).toHaveTextContent(
      '28 Des 2026'
    );

    await fireEvent.press(screen.getByTestId('manual-saved-dismiss-button'));
    expect(screen.queryByTestId('manual-expense-saved-card')).toBeNull();

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('validates amount (empty, zero, over-max), merchant (empty, >100 Unicode chars, accepts 99+emoji), and invalid calendar date inline', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await openManualForm();

    // Empty submit rejects amount and merchant without firing HTTP.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    expect(screen.getByTestId('manual-amount-error')).toHaveTextContent(
      'Nominal wajib diisi.'
    );
    expect(screen.getByTestId('manual-merchant-error')).toHaveTextContent(
      'Nama toko wajib diisi.'
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // Zero amount + whitespace merchant + impossible date 2026-02-31.
    await fireEvent.changeText(screen.getByTestId('manual-amount-input'), '0');
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      '   '
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-date-input'),
      '2026-02-31'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    expect(screen.getByTestId('manual-amount-error')).toHaveTextContent(
      'Nominal harus lebih dari Rp0.'
    );
    expect(screen.getByTestId('manual-merchant-error')).toHaveTextContent(
      'Nama toko wajib diisi.'
    );
    expect(screen.getByTestId('manual-date-error')).toHaveTextContent(
      /Tanggal tidak valid/
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // Over-max amount + 101 Unicode code-point merchant (100 ASCII + 1 emoji).
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '1000000001'
    );
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '1.000.000.001'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      `${'A'.repeat(100)}🍜`
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-date-input'),
      '2026-12-29'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    expect(screen.getByTestId('manual-amount-error')).toHaveTextContent(
      'Nominal maksimal Rp1.000.000.000.'
    );
    expect(screen.getByTestId('manual-merchant-error')).toHaveTextContent(
      'Nama toko maksimal 100 karakter.'
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // 99 ASCII + 1 emoji (100 Unicode code points, 101 UTF-16 code units) IS accepted!
    const valid100UnicodeMerchant = `${'A'.repeat(99)}🍜`;
    expect(valid100UnicodeMerchant.length).toBe(101);
    expect(Array.from(valid100UnicodeMerchant)).toHaveLength(100);

    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      valid100UnicodeMerchant
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).merchant).toBe(
      valid100UnicodeMerchant
    );
  });

  it('blocks rapid double-taps on Simpan so only ONE POST /v1/expenses request fires', async () => {
    let resolveRequest: ((response: Response) => void) | null = null;
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRequest = resolve;
          })
      );

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '15000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );

    const submitButton = screen.getByTestId('manual-expense-submit-button');
    await fireEvent.press(submitButton);
    await fireEvent.press(submitButton);

    expect(screen.getByTestId('manual-expense-submit-button')).toHaveTextContent(
      'Menyimpan...'
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      resolveRequest?.(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));
    });

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reuses the exact same request_id across offline and timeout retries with honest uncertain copy', async () => {
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockImplementationOnce(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('AbortError'));
            });
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-29'}
        requestTimeoutMs={30}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );

    // Attempt 1: network drop.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-form-error')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-expense-form-error')).toHaveTextContent(
      /mungkin sudah tersimpan atau belum/
    );

    // Attempt 2: timeout.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-form-error')).toHaveTextContent(
        /Waktu tunggu server habis/
      );
    });

    // Attempt 3: succeeds with 201.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });

    expect(createIdMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const body1 = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const body2 = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    const body3 = JSON.parse(String(fetchMock.mock.calls[2][1]?.body));
    expect(body1.request_id).toBe(FAKE_REQUEST_ID_1);
    expect(body2.request_id).toBe(FAKE_REQUEST_ID_1);
    expect(body3.request_id).toBe(FAKE_REQUEST_ID_1);
  });

  it('maps server 422 validation_error fields to inline field errors', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: {
              amount: 'Nominal harus lebih dari 0.',
              merchant: 'Nama toko tidak valid.',
              spent_on: 'Tanggal di luar rentang.',
            },
          },
        })
      );

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '15000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-amount-error')).toBeTruthy();
    });

    expect(screen.getByTestId('manual-amount-error')).toHaveTextContent(
      'Nominal harus lebih dari 0.'
    );
    expect(screen.getByTestId('manual-merchant-error')).toHaveTextContent(
      'Nama toko tidak valid.'
    );
    expect(screen.getByTestId('manual-date-error')).toHaveTextContent(
      'Tanggal di luar rentang.'
    );
    expect(screen.queryByTestId('manual-expense-form-error')).toBeNull();
  });

  it('calls handleSessionExpired with the exact submitted token on 401 invalid_session and returns to LoginScreen', async () => {
    const clearStoredSession = jest.fn().mockResolvedValue(true);
    const onSessionExpired = jest.fn();
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(401, {
          error: {
            code: 'invalid_session',
            message: 'Sesi berakhir. Silakan masuk lagi.',
          },
        })
      );

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        clearStoredSession={clearStoredSession}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        onSessionExpired={onSessionExpired}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '15000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-session-expired-banner')).toBeTruthy();
    });

    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).toHaveBeenCalledWith(
      'Sesi berakhir. Silakan masuk lagi.',
      FAKE_TOKEN_A
    );
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();
  });

  it('opens ManualExpenseScreen with info banner from #10 422 amount_not_found Isi manual and submits via POST /v1/expenses with a fresh request_id', async () => {
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const receiptFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(422, {
          error: {
            code: 'amount_not_found',
            message: 'Nominal tidak terbaca. Isi sendiri, ya.',
          },
        })
      );

    const manualFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));
    const onOpenManualInput = jest.fn();

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: manualFetchMock })
        }
        createRequestId={createIdMock}
        extractText={jest.fn().mockResolvedValue('WARUNG BU SARI\n28 Des 2026')}
        getTodayLocalDate={() => '2026-12-29'}
        onOpenManualInput={onOpenManualInput}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    // Clear active share intent before tapping Isi manual.
    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    await fireEvent.press(screen.getByText('Isi manual'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();
    });

    expect(onOpenManualInput).toHaveBeenCalledTimes(1);
    expect(onOpenManualInput).toHaveBeenCalledWith('amount_not_found');

    expect(screen.getByTestId('manual-expense-fallback-banner')).toHaveTextContent(
      'Nominal tidak terbaca. Isi sendiri, ya.'
    );

    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });

    // Share overlay is cleared and manual request used a fresh request_id.
    expect(screen.queryByTestId('receipt-manual-fallback')).toBeNull();
    expect(receiptFetchMock).toHaveBeenCalledTimes(1);
    expect(manualFetchMock).toHaveBeenCalledTimes(1);

    const receiptBody = JSON.parse(
      String(receiptFetchMock.mock.calls[0][1]?.body)
    );
    const manualBody = JSON.parse(
      String(manualFetchMock.mock.calls[0][1]?.body)
    );
    expect(receiptBody.request_id).toBe(FAKE_REQUEST_ID_1);
    expect(manualBody.request_id).toBe(FAKE_REQUEST_ID_2);
    expect(manualBody.request_id).not.toBe(receiptBody.request_id);
  });

  it('clears the #10 share fallback overlay cleanly when cancelling ManualExpenseScreen', async () => {
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(screen.queryByTestId('receipt-manual-fallback')).toBeNull();
    expect(screen.getByTestId('home-manual-expense-fab')).toBeTruthy();
  });

  it('aborts in-flight save, closes ManualExpenseScreen, and clears form state when switching accounts', async () => {
    let capturedSignal: AbortSignal | undefined;
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            capturedSignal = init?.signal ?? undefined;
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('AbortError'));
            });
          })
      );

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '15000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(capturedSignal?.aborted).toBe(false);

    // Switch from Account A to Account B while save is in flight.
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_B}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_2}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();
    expect(capturedSignal?.aborted).toBe(true);

    // Reopening the manual form under Account B starts clean with empty fields.
    await openManualForm();
    expect(screen.getByTestId('manual-amount-input').props.value).toBe('');
    expect(screen.getByTestId('manual-merchant-input').props.value).toBe('');
  });

  it('aborts and resets useManualExpenseForm directly if authToken changes while mounted', async () => {
    let capturedSignal: AbortSignal | undefined;
    const onSaved = jest.fn();
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            capturedSignal = init?.signal ?? undefined;
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('AbortError'));
            });
          })
      );

    const hook = await renderHook(
      ({ token }: { readonly token: string | null }) =>
        useManualExpenseForm({
          apiUrl: FAKE_API_URL,
          authToken: token,
          createExpense: (options) =>
            createManualExpense({ ...options, fetchImpl: fetchMock }),
          createRequestId: () => FAKE_REQUEST_ID_1,
          getTodayLocalDate: () => '2026-12-29',
          onSaved,
        }),
      { initialProps: { token: FAKE_TOKEN_A as string | null } }
    );

    await act(async () => {
      hook.result.current.setAmountText('15000');
      hook.result.current.setMerchant('Warung Bu Sari');
    });

    let pendingSubmit: Promise<void> | undefined;
    await act(async () => {
      pendingSubmit = hook.result.current.submit();
      await Promise.resolve();
    });

    expect(hook.result.current.isSubmitting).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    await hook.rerender({ token: FAKE_TOKEN_B });
    await act(async () => {
      await pendingSubmit;
    });

    expect(capturedSignal?.aborted).toBe(true);
    expect(hook.result.current.isSubmitting).toBe(false);
    expect(hook.result.current.amountText).toBe('');
    expect(hook.result.current.merchant).toBe('');
    expect(onSaved).not.toHaveBeenCalled();

    await hook.unmount();
  });

  it('keeps invalid pasted amounts verbatim and shows an inline error instead of silently stripping them into another number', async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Warung Bu Sari'
    );

    for (const badInput of [
      'Rp25.000,00',
      '25.000,50',
      '-5000',
      '25.00',
      '1,000',
      'abc',
    ]) {
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        ''
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        badInput
      );
      expect(screen.getByTestId('manual-amount-input').props.value).toBe(
        badInput
      );
      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      expect(screen.getByTestId('manual-amount-error')).toBeTruthy();
    }

    expect(fetchMock).not.toHaveBeenCalled();

    // Smooth normal typing + genuine keyboard Backspace re-formatting works cleanly,
    // while pasting "25.00" over "25.000" without Backspace is preserved and rejected.
    await fireEvent.changeText(screen.getByTestId('manual-amount-input'), '');
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '25.000'
    );

    // Pasting "25.00" over "25.000" (no Backspace keyPress) must NOT become "2.500".
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25.00'
    );
    expect(screen.getByTestId('manual-amount-input').props.value).toBe('25.00');
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    expect(screen.getByTestId('manual-amount-error')).toBeTruthy();

    // Genuine keyboard Backspace on "25.000" reformats cleanly to "2.500".
    await fireEvent.changeText(screen.getByTestId('manual-amount-input'), '');
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent(screen.getByTestId('manual-amount-input'), 'keyPress', {
      nativeEvent: { key: 'Backspace' },
    });
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25.00'
    );
    expect(screen.getByTestId('manual-amount-input').props.value).toBe('2.500');
  });

  it('freezes the submitted payload and locks editing during uncertain retries, and only unlocks with a fresh request_id after a clear 422 rejection', async () => {
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: {
              amount: 'Nominal tidak valid.',
            },
          },
        })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );

    // Attempt 1 fails with uncertain network drop -> form MUST freeze and lock editing.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    expect(
      screen.getByTestId('manual-expense-uncertain-banner')
    ).toHaveTextContent(/Belum pasti tersimpan/);
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(
      false
    );
    expect(screen.getByTestId('manual-merchant-input').props.editable).toBe(
      false
    );
    expect(screen.getByTestId('manual-date-input').props.editable).toBe(false);

    // Attempted edits while frozen must be ignored.
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '10000'
    );
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '25.000'
    );

    // Attempt 2 resends the exact frozen Rp25.000 payload with FAKE_REQUEST_ID_1;
    // server clearly rejects with 422 -> unlocks form and clears frozen request_id.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-amount-error')).toHaveTextContent(
        'Nominal tidak valid.'
      );
    });

    expect(screen.queryByTestId('manual-expense-uncertain-banner')).toBeNull();
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(true);
    expect(screen.getByTestId('manual-merchant-input').props.editable).toBe(
      true
    );

    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retryBody).toEqual({
      request_id: FAKE_REQUEST_ID_1,
      amount: 25000,
      merchant: 'Fotokopi Kampus',
      spent_on: '2026-12-29',
    });

    // Editing now works and next submit mints a fresh request_id (FAKE_REQUEST_ID_2).
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '15000'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });

    const thirdBody = JSON.parse(String(fetchMock.mock.calls[2][1]?.body));
    expect(thirdBody.request_id).toBe(FAKE_REQUEST_ID_2);
    expect(thirdBody.amount).toBe(15000);
    expect(createIdMock).toHaveBeenCalledTimes(2);
  });

  it('blocks leaving while actively submitting, then allows returning to Home once in uncertain_retry without trapping the user', async () => {
    let hardwareBackCallback: (() => boolean | null | undefined) | null = null;
    jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((eventName, handler) => {
        if (eventName === 'hardwareBackPress') {
          hardwareBackCallback = () =>
            (handler as () => boolean | null | undefined)();
        }
        return { remove: jest.fn() };
      });

    let rejectFirstRequest: ((reason?: unknown) => void) | null = null;
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectFirstRequest = reject;
          })
      );

    const pendingStorage = createTestPendingStorage();

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={pendingStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // While actively submitting: Kembali is disabled and hardware Back is blocked.
    expect(
      screen.getByTestId('manual-expense-back-button').props.accessibilityState
        .disabled
    ).toBe(true);
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();

    let backHandled = false;
    await act(async () => {
      backHandled = Boolean(hardwareBackCallback?.());
    });
    expect(backHandled).toBe(true);
    expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();
    expect(screen.getByTestId('manual-leave-blocked-notice')).toBeTruthy();

    // Transition to uncertain_retry -> user is NOT trapped and can return to Home
    // without any discard dialog because the pending save is safely persisted.
    await act(async () => {
      rejectFirstRequest?.(new TypeError('Network request failed'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    expect(
      screen.getByTestId('manual-expense-back-button').props.accessibilityState
        .disabled
    ).toBe(false);

    await act(async () => {
      backHandled = Boolean(hardwareBackCallback?.());
    });
    expect(backHandled).toBe(true);

    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });
    expect(screen.queryByTestId('manual-discard-confirm-sheet')).toBeNull();
  });

  it('closes immediately when clean, confirms before discarding unsaved edits on Kembali and Android Back, and preserves edits on Lanjut isi', async () => {
    let hardwareBackCallback: (() => boolean | null | undefined) | null = null;
    jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((eventName, handler) => {
        if (eventName === 'hardwareBackPress') {
          hardwareBackCallback = () =>
            (handler as () => boolean | null | undefined)();
        }
        return { remove: jest.fn() };
      });

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    // Clean form closes immediately without confirmation prompt.
    await openManualForm();
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    expect(screen.getByTestId('home-screen')).toBeTruthy();

    // Dirty form opens discard confirmation on Android hardware Back.
    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '15000'
    );

    let backHandled = false;
    await act(async () => {
      backHandled = Boolean(hardwareBackCallback?.());
    });
    expect(backHandled).toBe(true);
    expect(screen.getByTestId('manual-discard-confirm-sheet')).toBeTruthy();

    // Choosing "Lanjut isi" keeps the form open and preserves edits.
    await fireEvent.press(screen.getByTestId('manual-discard-cancel-button'));
    expect(screen.queryByTestId('manual-discard-confirm-sheet')).toBeNull();
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '15.000'
    );

    // Pressing Kembali shows confirmation again; choosing "Buang" discards and returns Home.
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    expect(screen.getByTestId('manual-discard-confirm-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('manual-discard-confirm-button'));
    expect(screen.getByTestId('home-screen')).toBeTruthy();
  });

  it('defers incoming shared receipts while ManualExpenseScreen is open and processes them once the manual form finishes, but drops them on account switch', async () => {
    const extractTextMock = jest
      .fn()
      .mockResolvedValue('WARUNG BU SARI\nTotal Rp20.000');
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const manualFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));
    const receiptFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(201, {
          id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
          amount: 20000,
          merchant: 'WARUNG BU SARI',
          spent_on: '2026-12-29',
          source: 'receipt',
          created_at: '2026-12-29T07:00:00Z',
        })
      );

    const { rerender, unmount } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: manualFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );

    // Incoming shared receipt arrives while manual form is open -> MUST defer!
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: manualFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    // Manual form stays open with edits intact; OCR has NOT run yet!
    expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '25.000'
    );
    expect(extractTextMock).not.toHaveBeenCalled();

    // Clear active shareIntent before finishing manual form.
    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    // Save manual form -> deferred receipt MUST now process immediately.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(manualFetchMock).toHaveBeenCalledTimes(1);
    expect(extractTextMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(receiptFetchMock).toHaveBeenCalledTimes(1);
    await unmount();

    // Account switch while a deferred share is queued MUST drop and clean up the deferred image.
    const extractAccountB = jest.fn();
    const cleanupAccountA = jest.fn().mockResolvedValue(true);
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };

    const secondRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupAccountA}
        extractText={extractAccountB}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await openManualForm();
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await secondRender.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupAccountA}
        extractText={extractAccountB}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };
    await secondRender.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_B}
        cleanupCachedImage={cleanupAccountA}
        extractText={extractAccountB}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(cleanupAccountA).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(extractAccountB).not.toHaveBeenCalled();
  });

  it('updates Hari ini dynamically when the form stays open past midnight', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 50));

    let appStateListener: ((state: AppStateStatus) => void) | null = null;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListener = listener;
        return { remove: jest.fn() };
      });

    await render(<StrugoApp authToken={FAKE_TOKEN_A} />);

    await openManualForm();
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );

    // Advance past local midnight to 2026-12-30 00:00:05.
    await act(async () => {
      jest.advanceTimersByTime(15_000);
      appStateListener?.('active');
    });

    await fireEvent.press(screen.getByTestId('manual-date-chip-today'));
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-30'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '30 Des 2026'
    );

    await fireEvent.press(screen.getByTestId('manual-date-chip-yesterday'));
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );
  });

  it('blocks truly simultaneous synchronous double-taps on Simpan in the same tick before React re-renders', async () => {
    let resolveRequest: ((response: Response) => void) | null = null;
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRequest = resolve;
          })
      );

    const onSaved = jest.fn();
    const hook = await renderHook(() =>
      useManualExpenseForm({
        apiUrl: FAKE_API_URL,
        authToken: FAKE_TOKEN_A,
        createExpense: (options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock }),
        createRequestId: () => FAKE_REQUEST_ID_1,
        getTodayLocalDate: () => '2026-12-29',
        onSaved,
      })
    );

    await act(async () => {
      hook.result.current.setAmountText('15000');
      hook.result.current.setMerchant('Fotokopi Kampus');
    });

    let firstSubmit: Promise<void> | undefined;
    let secondSubmit: Promise<void> | undefined;
    await act(async () => {
      firstSubmit = hook.result.current.submit();
      secondSubmit = hook.result.current.submit();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRequest?.(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));
      await Promise.all([firstSubmit, secondSubmit]);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(SAMPLE_SAVED_EXPENSE);
    await hook.unmount();
  });

  it('prevents rapid double-taps on ReceiptShareView Isi manual from calling onManualInputPress twice', async () => {
    const onManualInputPress = jest.fn(() => true);

    await render(
      <ReceiptShareView
        onCancelDuplicate={jest.fn()}
        onConfirmDuplicate={jest.fn()}
        onDismiss={jest.fn()}
        onManualInputPress={onManualInputPress}
        onRetry={jest.fn()}
        state={{
          status: 'manual_fallback',
          flowId: 7,
          reason: 'amount_not_found',
          message: 'Nominal tidak terbaca. Isi sendiri, ya.',
        }}
      />
    );

    const button = screen.getByTestId('manual-fallback-open-button');
    await fireEvent.press(button);
    await fireEvent.press(button);

    expect(onManualInputPress).toHaveBeenCalledTimes(1);
    expect(onManualInputPress).toHaveBeenCalledWith(
      'amount_not_found',
      'Nominal tidak terbaca. Isi sendiri, ya.'
    );
  });

  it('persists a pending manual expense across app restart after disconnect, gates all entry points pending-first, and retries with the exact same request_id', async () => {
    const sharedPendingStorage = createTestPendingStorage();
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const firstSessionFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    const firstApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: firstSessionFetch })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    // User returns to Home, then closes the app completely (unmount).
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });
    await firstApp.unmount();

    // Fresh app instance mounts after restart with the same secure storage.
    const secondSessionFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    const secondApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: secondSessionFetch })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });
    expect(screen.getByTestId('home-pending-manual-amount')).toHaveTextContent(
      'Rp25.000'
    );
    expect(
      screen.getByTestId('home-pending-manual-merchant')
    ).toHaveTextContent('Fotokopi Kampus');
    expect(screen.getByTestId('home-pending-manual-date')).toHaveTextContent(
      '29 Des 2026'
    );

    // Tapping "+ Catat manual" while pending exists MUST reopen the pending save first.
    await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '25.000'
    );
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(
      false
    );
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });

    // Tapping "Lanjutkan simpan" reopens the frozen pending submission and retries with FAKE_REQUEST_ID_1.
    await fireEvent.press(
      screen.getByTestId('home-resume-pending-manual-button')
    );
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });

    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();
    expect(secondSessionFetch).toHaveBeenCalledTimes(1);
    const retryBody = JSON.parse(
      String(secondSessionFetch.mock.calls[0][1]?.body)
    ) as CreateManualExpensePayload;
    expect(retryBody).toEqual({
      request_id: FAKE_REQUEST_ID_1,
      amount: 25000,
      merchant: 'Fotokopi Kampus',
      spent_on: '2026-12-29',
    });
    expect(createIdMock).toHaveBeenCalledTimes(1);

    await secondApp.unmount();

    // Reopening again after 201 must NOT resurrect any pending card.
    const thirdApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );
    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();
    await thirdApp.unmount();
  });

  it('reopens a persisted pending expense first when tapping Isi manual from OCR fallback, and clears pending storage on account switch', async () => {
    const sharedPendingStorage = createTestPendingStorage();
    const failFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: failFetch })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });

    // Share an unreadable receipt -> manual_fallback -> tapping Isi manual MUST reopen pending first.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: failFetch })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-merchant-input').props.value).toBe(
      'Fotokopi Kampus'
    );

    // Switching to Account B must immediately clear both UI and secure storage.
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_B}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: failFetch })
        }
        createRequestId={() => FAKE_REQUEST_ID_2}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();
  });

  it('keeps the first queued shared receipt intact and notifies the user when a second receipt or share error arrives while the manual form is open', async () => {
    const extractTextMock = jest
      .fn()
      .mockResolvedValue('WARUNG BU SARI\nTotal Rp20.000');
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const receiptFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(201, {
          id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
          amount: 20000,
          merchant: 'WARUNG BU SARI',
          spent_on: '2026-12-29',
          source: 'receipt',
          created_at: '2026-12-29T07:00:00Z',
        })
      );

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    await openManualForm();

    // First shared receipt arrives and is queued.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );
    expect(screen.queryByTestId('manual-deferred-share-notice')).toBeNull();

    // Second shared receipt arrives while first is queued -> MUST keep first, clean up second, and notify!
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    });
    expect(cleanupMock).not.toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(screen.getByTestId('manual-deferred-share-notice')).toHaveTextContent(
      /antre/i
    );

    // Share error arrives while first receipt is still queued -> MUST keep first receipt intact and notify!
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: 'share_decode_failed',
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    expect(cleanupMock).not.toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(screen.getByTestId('manual-deferred-share-notice')).toHaveTextContent(
      /tetap antre/i
    );

    // Closing the clean manual form MUST process the preserved FIRST receipt (FAKE_IMAGE_URI)!
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(extractTextMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
  });

  it('surfaces a clear retryable error and does not send POST /v1/expenses when secure storage fails to persist before sending', async () => {
    const failingStorage: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: jest.fn().mockRejectedValue(new Error('Keystore unavailable')),
      clear: jest.fn().mockResolvedValue(true),
    };
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={failingStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-form-error')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-expense-form-error')).toHaveTextContent(
      /Gagal menyimpan cadangan di HP/i
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(true);
  });

  it('waits for pending-storage hydration before opening manual form on + Catat manual and Isi manual so a blank form cannot overwrite a persisted pending save', async () => {
    const persistedPending: CreateManualExpensePayload = {
      request_id: FAKE_REQUEST_ID_1,
      amount: 25000,
      merchant: 'Fotokopi Kampus',
      spent_on: '2026-12-29',
    };

    // Part A: Tapping + Catat manual while hydration is still loading.
    const loadGateA: {
      resolve: ((result: PendingManualExpenseLoadResult) => void) | null;
    } = { resolve: null };
    const slowStorageA: PendingManualExpenseStorage = {
      load: jest.fn(
        () =>
          new Promise<PendingManualExpenseLoadResult>((resolve) => {
            loadGateA.resolve = resolve;
          })
      ),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(true),
    };

    const appA = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={slowStorageA}
      />
    );

    await waitFor(() => {
      expect(slowStorageA.load).toHaveBeenCalledTimes(1);
    });

    await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();

    await act(async () => {
      loadGateA.resolve?.({ ok: true, payload: persistedPending });
    });

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-amount-input').props.value).toBe(
      '25.000'
    );
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(
      false
    );
    await appA.unmount();

    // Part B: Tapping Isi manual from OCR fallback while hydration is still loading.
    const loadGateB: {
      resolve: ((result: PendingManualExpenseLoadResult) => void) | null;
    } = { resolve: null };
    const slowStorageB: PendingManualExpenseStorage = {
      load: jest.fn(
        () =>
          new Promise<PendingManualExpenseLoadResult>((resolve) => {
            loadGateB.resolve = resolve;
          })
      ),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(true),
    };

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const appB = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={slowStorageB}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    await waitFor(() => {
      expect(slowStorageB.load).toHaveBeenCalledTimes(1);
    });

    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();

    await act(async () => {
      loadGateB.resolve?.({ ok: true, payload: persistedPending });
    });

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-merchant-input').props.value).toBe(
      'Fotokopi Kampus'
    );
    await appB.unmount();
  });

  it('shows a retryable storage error card on transient read failure, blocks blank manual forms, preserves storage, and recovers on Coba lagi', async () => {
    let raw: string | null = null;
    let shouldFailNextRead = false;
    const deleteMock = jest.fn(async () => {
      raw = null;
    });
    const flakyStore: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(async () => {
        if (shouldFailNextRead) {
          shouldFailNextRead = false;
          throw new Error('Transient Keystore read error');
        }
        return raw;
      }),
      setItemAsync: jest.fn(async (_key, value) => {
        raw = value;
      }),
      deleteItemAsync: deleteMock,
    };
    const flakyStorage = createPendingManualExpenseStorage(flakyStore);

    const failFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    const firstApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: failFetch })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={flakyStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    await firstApp.unmount();

    // Reopen app while Keystore read fails transiently.
    deleteMock.mockClear();
    shouldFailNextRead = true;

    const secondApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={flakyStorage}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByTestId('home-pending-storage-error-card')
      ).toBeTruthy();
    });
    expect(deleteMock).not.toHaveBeenCalled();

    // Tapping + Catat manual MUST NOT open a blank form while storage read failed.
    await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();

    // Tapping Coba lagi retries load() and recovers the preserved pending expense.
    await fireEvent.press(
      screen.getByTestId('home-pending-storage-retry-button')
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });
    expect(screen.getByTestId('home-pending-manual-amount')).toHaveTextContent(
      'Rp25.000'
    );
    await secondApp.unmount();
  });

  it('isolates the first queued receipt to a unique cache path so a second receipt with the exact same filename cannot delete or overwrite it', async () => {
    const isolatedFirstUri =
      'file:///data/user/0/com.strugo.app/cache/strugo-queued-unique-1.jpg';
    const isolateMock = jest.fn().mockResolvedValue(isolatedFirstUri);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const extractTextMock = jest
      .fn()
      .mockResolvedValue('WARUNG BU SARI\nTotal Rp20.000');
    const receiptFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(201, {
          id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
          amount: 20000,
          merchant: 'WARUNG BU SARI',
          spent_on: '2026-12-29',
          source: 'receipt',
          created_at: '2026-12-29T07:00:00Z',
        })
      );

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        isolateCachedImage={isolateMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    await openManualForm();

    // First shared receipt arrives at FAKE_IMAGE_URI.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        isolateCachedImage={isolateMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    expect(isolateMock).toHaveBeenCalledTimes(1);
    expect(isolateMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);

    // Reset shareIntent, then share a SECOND receipt with the EXACT SAME filename/URI!
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        isolateCachedImage={isolateMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={cleanupMock}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        isolateCachedImage={isolateMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    });
    expect(cleanupMock).not.toHaveBeenCalledWith(isolatedFirstUri);
    expect(screen.getByTestId('manual-deferred-share-notice')).toBeTruthy();

    // Close clean manual form -> OCR runs on the isolated first URI!
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(extractTextMock).toHaveBeenCalledWith(isolatedFirstUri);
  });

  it('warns in the logout confirmation sheet when a pending manual expense exists and preserves a failed receipt card after closing or saving a pending manual expense', async () => {
    const sharedPendingStorage = createTestPendingStorage();
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );

    // Create a pending manual expense.
    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });

    // Small Fix 1: Logout confirmation warns about clearing the pending manual expense.
    await fireEvent.press(screen.getByTestId('logout-button'));
    expect(screen.getByTestId('logout-confirm-sheet')).toBeTruthy();
    expect(screen.getByTestId('logout-confirm-description')).toHaveTextContent(
      /catatan manual yang belum pasti tersimpan/i
    );
    await fireEvent.press(screen.getByTestId('logout-cancel-button'));

    // Small Fix 2: Share an unreadable receipt -> tap Isi manual -> opens pending first ->
    // returning via Kembali AND later completing/saving the pending save MUST keep the
    // failed receipt's Isi manual card intact!
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={sharedPendingStorage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    // Returning via Kembali preserves receipt-manual-fallback card.
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    // Reopening from receipt-manual-fallback and saving the pending expense ALSO preserves it.
    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    // Now tapping Isi manual opens a clean manual form for the failed receipt with the info banner!
    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-fallback-banner')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-amount-input').props.value).toBe('');
  });

  it('shows the pending-storage error card alongside receipt fallback, disables Isi manual without permanently locking it, and opens ManualExpenseScreen after Coba lagi recovers', async () => {
    let shouldFailRead = true;
    const flakyStorage: PendingManualExpenseStorage = {
      load: jest.fn(async (): Promise<PendingManualExpenseLoadResult> => {
        if (shouldFailRead) {
          shouldFailRead = false;
          return {
            ok: false,
            message:
              'Gagal membaca catatan manual yang tersimpan di HP. Coba lagi untuk memastikan tidak ada data ganda.',
          };
        }
        return { ok: true, payload: null };
      }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(true),
    };

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={flakyStorage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
      expect(
        screen.getByTestId('home-pending-storage-error-card')
      ).toBeTruthy();
    });

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    const manualButton = screen.getByTestId('manual-fallback-open-button');
    expect(manualButton.props.accessibilityState.disabled).toBe(true);

    // Pressing disabled/blocked Isi manual must neither open the form nor lock the button.
    await fireEvent.press(manualButton);
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();

    // Recover storage via Coba lagi -> error card disappears and Isi manual works on the SAME receipt.
    await fireEvent.press(
      screen.getByTestId('home-pending-storage-retry-button')
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId('home-pending-storage-error-card')
      ).toBeNull();
    });
    expect(
      screen.getByTestId('manual-fallback-open-button').props.accessibilityState
        .disabled
    ).toBe(false);

    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();
    });
    expect(screen.getByTestId('manual-expense-fallback-banner')).toBeTruthy();
  });

  it('does not lock ReceiptShareView Isi manual when onManualInputPress returns false', async () => {
    const onManualInputPress = jest
      .fn<boolean, [string, string | undefined]>()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);

    await render(
      <ReceiptShareView
        onCancelDuplicate={jest.fn()}
        onConfirmDuplicate={jest.fn()}
        onDismiss={jest.fn()}
        onManualInputPress={onManualInputPress}
        onRetry={jest.fn()}
        state={{
          status: 'manual_fallback',
          flowId: 11,
          reason: 'amount_not_found',
          message: 'Nominal tidak terbaca. Isi sendiri, ya.',
        }}
      />
    );

    const button = screen.getByTestId('manual-fallback-open-button');
    await fireEvent.press(button);
    await fireEvent.press(button);
    await fireEvent.press(button);

    expect(onManualInputPress).toHaveBeenCalledTimes(2);
  });

  it('times out hanging pending-storage hydration after 5 seconds, ignores late resolution, and recovers on Coba lagi', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });

    const persistedPending: CreateManualExpensePayload = {
      request_id: FAKE_REQUEST_ID_1,
      amount: 25000,
      merchant: 'Fotokopi Kampus',
      spent_on: '2026-12-29',
    };

    let resolveFirstLoad:
      | ((result: PendingManualExpenseLoadResult) => void)
      | null = null;
    let loadAttempt = 0;

    const hangingStorage: PendingManualExpenseStorage = {
      load: jest.fn(() => {
        loadAttempt += 1;
        if (loadAttempt === 1) {
          return new Promise<PendingManualExpenseLoadResult>((resolve) => {
            resolveFirstLoad = resolve;
          });
        }
        return Promise.resolve({ ok: true, payload: persistedPending });
      }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(true),
    };

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={hangingStorage}
      />
    );

    await waitFor(() => {
      expect(hangingStorage.load).toHaveBeenCalledTimes(1);
    });

    // Queue a manual open while loading; timeout must clear it so late resolution cannot open it.
    await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(4_999);
    });
    expect(screen.queryByTestId('home-pending-storage-error-card')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });

    // Assert synchronously right at 5,000 ms (without waitFor advancing fake timers).
    expect(
      screen.getByTestId('home-pending-storage-error-card')
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Pemeriksaan catatan tertunda terlalu lama. Coba lagi untuk memastikan tidak ada data ganda.'
      )
    ).toBeTruthy();

    // Late resolution from the timed-out first load must be completely ignored.
    await act(async () => {
      resolveFirstLoad?.({ ok: true, payload: null });
    });
    expect(screen.getByTestId('home-pending-storage-error-card')).toBeTruthy();
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();

    // Tapping Coba lagi runs a fresh load and recovers cleanly.
    await fireEvent.press(
      screen.getByTestId('home-pending-storage-retry-button')
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });
    expect(screen.getByTestId('home-pending-manual-amount')).toHaveTextContent(
      'Rp25.000'
    );

    await app.unmount();
  });

  it('invokes cleanupOrphanedQueuedImages once on app startup', async () => {
    const cleanupOrphanedMock = jest.fn().mockResolvedValue(2);

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupOrphanedQueuedImages={cleanupOrphanedMock}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );

    await waitFor(() => {
      expect(cleanupOrphanedMock).toHaveBeenCalledTimes(1);
    });

    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupOrphanedQueuedImages={cleanupOrphanedMock}
        getTodayLocalDate={() => '2026-12-29'}
      />
    );
    expect(cleanupOrphanedMock).toHaveBeenCalledTimes(1);
  });

  it('cancels a queued manual-open intent when Tutup is pressed while pending storage is still loading', async () => {
    let resolveLoad:
      | ((result: PendingManualExpenseLoadResult) => void)
      | null = null;
    const slowStorage: PendingManualExpenseStorage = {
      load: jest.fn(
        () =>
          new Promise<PendingManualExpenseLoadResult>((resolve) => {
            resolveLoad = resolve;
          })
      ),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(true),
    };

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        extractText={jest.fn().mockResolvedValue('   ')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={slowStorage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
      expect(slowStorage.load).toHaveBeenCalledTimes(1);
    });

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    // Tap Isi manual while loading (queues intent), then tap Tutup to cancel.
    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();

    await fireEvent.press(screen.getByTestId('receipt-dismiss-button'));
    await waitFor(() => {
      expect(screen.queryByTestId('receipt-manual-fallback')).toBeNull();
    });

    // Now storage hydration finishes -> ManualExpenseScreen MUST NOT open!
    await act(async () => {
      resolveLoad?.({ ok: true, payload: null });
    });

    expect(screen.queryByTestId('manual-expense-screen')).toBeNull();
    expect(screen.getByTestId('home-screen')).toBeTruthy();
  });

  it('warns about pending manual saves in the logout confirmation sheet while storage hydration is still loading', async () => {
    const neverResolvingStorage: PendingManualExpenseStorage = {
      load: jest.fn(
        () => new Promise<PendingManualExpenseLoadResult>(() => {})
      ),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(true),
    };

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={neverResolvingStorage}
      />
    );

    await waitFor(() => {
      expect(neverResolvingStorage.load).toHaveBeenCalledTimes(1);
    });

    await fireEvent.press(screen.getByTestId('logout-button'));
    expect(screen.getByTestId('logout-confirm-sheet')).toBeTruthy();
    expect(screen.getByTestId('logout-confirm-description')).toHaveTextContent(
      /catatan manual yang belum pasti tersimpan/i
    );

    await app.unmount();
  });

  it('recovers via Coba lagi after the exact 5-second default timeout even when the real storage first getItemAsync hangs forever', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });

    const keyA = await derivePendingExpenseAccountKey(FAKE_TOKEN_A);
    const persistedPending: CreateManualExpensePayload = {
      request_id: FAKE_REQUEST_ID_1,
      amount: 25000,
      merchant: 'Fotokopi Kampus',
      spent_on: '2026-12-29',
    };
    const storedRaw = JSON.stringify({
      accountKey: keyA,
      payload: persistedPending,
    });

    let getItemCallCount = 0;
    let resolveHungFirstGet: ((value: string | null) => void) | null = null;
    const fakeStore: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(() => {
        getItemCallCount += 1;
        if (getItemCallCount === 1) {
          return new Promise<string | null>((resolve) => {
            resolveHungFirstGet = resolve;
          });
        }
        return Promise.resolve(storedRaw);
      }),
      setItemAsync: jest.fn().mockResolvedValue(undefined),
      deleteItemAsync: jest.fn().mockResolvedValue(undefined),
    };
    const realPendingStorage = createPendingManualExpenseStorage(fakeStore);

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={realPendingStorage}
      />
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fakeStore.getItemAsync).toHaveBeenCalledTimes(1);

    // Exact 5,000 ms default timeout boundary (no waitFor advancing timers).
    await act(async () => {
      jest.advanceTimersByTime(4_999);
    });
    expect(screen.queryByTestId('home-pending-storage-error-card')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(
      screen.getByTestId('home-pending-storage-error-card')
    ).toBeTruthy();

    // Tapping Coba lagi must immediately issue a second getItemAsync and recover the pending card.
    await fireEvent.press(
      screen.getByTestId('home-pending-storage-retry-button')
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fakeStore.getItemAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    expect(screen.getByTestId('home-pending-manual-amount')).toHaveTextContent(
      'Rp25.000'
    );

    // Even if the first hung getItemAsync resolves late with corrupt JSON, storage is never wiped.
    await act(async () => {
      resolveHungFirstGet?.('{broken-late-json');
      await Promise.resolve();
    });
    expect(fakeStore.deleteItemAsync).not.toHaveBeenCalled();

    await app.unmount();
  });

  it('protects an active deferred queued receipt in App startup sweep via real shouldSkipUri wiring while deleting older orphans', async () => {
    const cacheDir = 'file:///data/user/0/com.strugo.app/cache/';
    const oldOrphanUri =
      'file:///data/user/0/com.strugo.app/cache/strugo-queued-old.jpg';
    const activeQueuedUri =
      'file:///data/user/0/com.strugo.app/cache/strugo-queued-active-launch.jpg';

    let resolveListFiles: ((uris: readonly string[]) => void) | null = null;
    const deleteFile = jest.fn();
    const cacheStorage: ReceiptCacheStorage = {
      getCacheDirectoryUri: () => cacheDir,
      deleteFile,
      listCacheFileUris: jest.fn(
        () =>
          new Promise<readonly string[]>((resolve) => {
            resolveListFiles = resolve;
          })
      ),
    };

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        getTodayLocalDate={() => '2026-12-29'}
        isolateCachedImage={jest.fn().mockResolvedValue(activeQueuedUri)}
        receiptCacheStorage={cacheStorage}
      />
    );

    // Open manual form and defer a receipt BEFORE startup listCacheFileUris resolves.
    await openManualForm();
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await app.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        getTodayLocalDate={() => '2026-12-29'}
        isolateCachedImage={jest.fn().mockResolvedValue(activeQueuedUri)}
        receiptCacheStorage={cacheStorage}
      />
    );

    // Startup sweep listing now resolves with BOTH the old orphan and the active queued receipt.
    await act(async () => {
      resolveListFiles?.([oldOrphanUri, activeQueuedUri]);
    });

    await waitFor(() => {
      expect(deleteFile).toHaveBeenCalledWith(oldOrphanUri);
    });
    expect(deleteFile).toHaveBeenCalledTimes(1);
    expect(deleteFile).not.toHaveBeenCalledWith(activeQueuedUri);

    await app.unmount();
  });

  it('protects an active in-flight receipt being OCRd when its filename starts with strugo-queued-', async () => {
    const cacheDir = 'file:///data/user/0/com.strugo.app/cache/';
    const oldOrphanUri =
      'file:///data/user/0/com.strugo.app/cache/strugo-queued-old.jpg';
    const incomingReceiptUri =
      'file:///data/user/0/com.strugo.app/cache/strugo-queued-incoming.jpg';

    let resolveListFiles: ((uris: readonly string[]) => void) | null = null;
    const deleteFile = jest.fn();
    const cacheStorage: ReceiptCacheStorage = {
      getCacheDirectoryUri: () => cacheDir,
      deleteFile,
      listCacheFileUris: jest.fn(
        () =>
          new Promise<readonly string[]>((resolve) => {
            resolveListFiles = resolve;
          })
      ),
    };

    const pendingExtractMock = jest.fn(() => new Promise<string>(() => {}));

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(incomingReceiptUri),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        extractText={pendingExtractMock}
        getTodayLocalDate={() => '2026-12-29'}
        receiptCacheStorage={cacheStorage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });

    await act(async () => {
      resolveListFiles?.([oldOrphanUri, incomingReceiptUri]);
    });

    await waitFor(() => {
      expect(deleteFile).toHaveBeenCalledWith(oldOrphanUri);
    });
    expect(deleteFile).toHaveBeenCalledTimes(1);
    expect(deleteFile).not.toHaveBeenCalledWith(incomingReceiptUri);

    await app.unmount();
  });

  it('uses distinct accessibility labels for the storage retry and receipt retry buttons when both cards are visible', async () => {
    const failingStorage: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({
        ok: false,
        message:
          'Gagal membaca catatan manual yang tersimpan di HP. Coba lagi untuk memastikan tidak ada data ganda.',
      }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(true),
    };

    const receiptFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        extractText={jest.fn().mockResolvedValue('WARUNG BU SARI\nTotal Rp25.000')}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={failingStorage}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(
        screen.getByTestId('home-pending-storage-error-card')
      ).toBeTruthy();
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });

    expect(
      screen.getByTestId('home-pending-storage-retry-button').props
        .accessibilityLabel
    ).toBe('Coba lagi muat catatan tertunda');
    expect(
      screen.getByTestId('receipt-retry-button').props.accessibilityLabel
    ).toBe('Coba lagi kirim struk');
    expect(
      screen.getByLabelText('Coba lagi muat catatan tertunda')
    ).toBeTruthy();
    expect(screen.getByLabelText('Coba lagi kirim struk')).toBeTruthy();
  });

  it('does not wipe storage when a timed-out first getItemAsync resolves with corrupt JSON BEFORE Coba lagi is pressed', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });

    const keyA = await derivePendingExpenseAccountKey(FAKE_TOKEN_A);
    const storedRaw = JSON.stringify({
      accountKey: keyA,
      payload: {
        request_id: FAKE_REQUEST_ID_1,
        amount: 25000,
        merchant: 'Fotokopi Kampus',
        spent_on: '2026-12-29',
      },
    });

    const hungFirstGetGate: {
      resolve: ((value: string | null) => void) | null;
    } = { resolve: null };
    let storedValue: string | null = storedRaw;

    const fakeStore: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(
        () =>
          new Promise<string | null>((resolve) => {
            hungFirstGetGate.resolve = resolve;
          })
      ),
      setItemAsync: jest.fn(async (_key, value) => {
        storedValue = value;
      }),
      deleteItemAsync: jest.fn(async () => {
        storedValue = null;
      }),
    };
    const realPendingStorage = createPendingManualExpenseStorage(fakeStore);

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={realPendingStorage}
      />
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fakeStore.getItemAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    expect(
      screen.getByTestId('home-pending-storage-error-card')
    ).toBeTruthy();

    // Resolve the timed-out first getItemAsync with corrupt JSON BEFORE pressing Coba lagi.
    await act(async () => {
      hungFirstGetGate.resolve?.('{not-valid-json');
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fakeStore.deleteItemAsync).not.toHaveBeenCalled();
    expect(fakeStore.setItemAsync).not.toHaveBeenCalled();
    expect(storedValue).toBe(storedRaw);

    await app.unmount();
  });

  it('protects a cold-launch strugo-queued-* shared receipt from being deleted by the startup sweep before OCR reads it', async () => {
    const cacheDir = 'file:///data/user/0/com.strugo.app/cache/';
    const oldOrphanUri =
      'file:///data/user/0/com.strugo.app/cache/strugo-queued-old-orphan.jpg';
    const coldLaunchUri =
      'file:///data/user/0/com.strugo.app/cache/strugo-queued-cold-launch.jpg';

    const sessionGate: {
      resolve:
        | ((session: { readonly token: string; readonly expires_at: string } | null) => void)
        | null;
    } = { resolve: null };

    const deleteFile = jest.fn();
    const cacheStorage: ReceiptCacheStorage = {
      getCacheDirectoryUri: () => cacheDir,
      deleteFile,
      listCacheFileUris: jest.fn(() => [oldOrphanUri, coldLaunchUri]),
    };

    const extractTextMock = jest
      .fn()
      .mockResolvedValue('WARUNG BU SARI\nTotal Rp25.000');
    const receiptFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(201, {
          id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
          amount: 25000,
          merchant: 'WARUNG BU SARI',
          spent_on: '2026-12-29',
          source: 'receipt',
          created_at: '2026-12-29T07:00:00Z',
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
            path: coldLaunchUri,
            mimeType: 'image/jpeg',
            fileName: 'strugo-queued-cold-launch.jpg',
            size: 64000,
            width: 1080,
            height: 1920,
            duration: null,
          },
        ],
      },
      resetShareIntent: jest.fn(),
      error: null,
    };

    const app = await render(
      <StrugoApp
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        extractText={extractTextMock}
        getTodayLocalDate={() => '2026-12-29'}
        loadStoredSession={() =>
          new Promise((resolve) => {
            sessionGate.resolve = resolve;
          })
        }
        pendingExpenseStorage={createTestPendingStorage()}
        receiptCacheStorage={cacheStorage}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
      />
    );

    // Startup sweep runs immediately on cold launch while session is still hydrating.
    await waitFor(() => {
      expect(deleteFile).toHaveBeenCalledWith(oldOrphanUri);
    });
    expect(deleteFile).toHaveBeenCalledTimes(1);
    expect(deleteFile).not.toHaveBeenCalledWith(coldLaunchUri);

    // Now session hydration finishes -> OCR processes coldLaunchUri cleanly!
    await act(async () => {
      sessionGate.resolve?.({
        token: FAKE_TOKEN_A,
        expires_at: '2099-01-01T00:00:00Z',
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(extractTextMock).toHaveBeenCalledWith(coldLaunchUri);

    await app.unmount();
  });

  it('preserves a manually typed date equal to today across midnight timer rollover while updating the Hari ini chip', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 50));

    const app = await render(<StrugoApp authToken={FAKE_TOKEN_A} />);

    await openManualForm();
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );

    await fireEvent.changeText(
      screen.getByTestId('manual-date-input'),
      '2026-12-29'
    );

    // Advance past local midnight via the rollover timer to 2026-12-30 00:00:05.
    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });

    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '29 Des 2026'
    );
    expect(
      screen.getByTestId('manual-date-chip-today').props.accessibilityState
        .selected
    ).toBe(false);
    expect(
      screen.getByTestId('manual-date-chip-yesterday').props.accessibilityState
        .selected
    ).toBe(true);

    // Tapping "Hari ini" after midnight switches to the new current day.
    await fireEvent.press(screen.getByTestId('manual-date-chip-today'));
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-30'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '30 Des 2026'
    );

    await app.unmount();
  });

  it('preserves a date manually edited to another day and typed back to today when returning to foreground past midnight', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 50));

    let appStateListener: ((state: AppStateStatus) => void) | null = null;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListener = listener;
        return { remove: jest.fn() };
      });

    const app = await render(<StrugoApp authToken={FAKE_TOKEN_A} />);

    await openManualForm();
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );

    await fireEvent.changeText(
      screen.getByTestId('manual-date-input'),
      '2026-12-28'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-date-input'),
      '2026-12-29'
    );

    // Simulate returning to foreground after midnight without firing the timer.
    await act(async () => {
      jest.setSystemTime(new Date(2026, 11, 30, 0, 5, 0));
      appStateListener?.('active');
    });

    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '29 Des 2026'
    );
    expect(
      screen.getByTestId('manual-date-chip-today').props.accessibilityState
        .selected
    ).toBe(false);

    await fireEvent.press(screen.getByTestId('manual-date-chip-today'));
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-30'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '30 Des 2026'
    );

    await app.unmount();
  });

  it('rolls over an untouched default date automatically past midnight while keeping the form clean', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 50));

    const app = await render(<StrugoApp authToken={FAKE_TOKEN_A} />);

    await openManualForm();
    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-29'
    );

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });

    expect(screen.getByTestId('manual-date-input').props.value).toBe(
      '2026-12-30'
    );
    expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
      '30 Des 2026'
    );
    expect(
      screen.getByTestId('manual-date-chip-today').props.accessibilityState
        .selected
    ).toBe(true);

    // Untouched form stays clean after midnight rollover (no discard prompt).
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    expect(screen.queryByTestId('manual-discard-confirm-sheet')).toBeNull();
    expect(screen.getByTestId('home-screen')).toBeTruthy();

    await app.unmount();
  });

  it('completes 201 save cleanly, shows saved confirmation instead of pending card, and resets form even when pendingManualExpenseStorage.clear() rejects', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    let storedRecord: CreateManualExpensePayload | null = null;
    const rejectingClearStorage: PendingManualExpenseStorage = {
      load: jest.fn(
        async (): Promise<PendingManualExpenseLoadResult> => ({
          ok: true,
          payload: storedRecord,
        })
      ),
      save: jest.fn(async (_accountKey, payload) => {
        storedRecord = payload;
      }),
      clear: jest
        .fn()
        .mockRejectedValue(new Error('SecureStore clear rejected')),
    };

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={rejectingClearStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );

    // Attempt 1 drops -> persists pending and enters uncertain_retry.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('home-pending-manual-card')).toBeTruthy();
    });

    // Attempt 2 succeeds with 201 while storage.clear() rejects!
    await fireEvent.press(
      screen.getByTestId('home-resume-pending-manual-button')
    );
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();
    expect(screen.getByTestId('manual-saved-merchant')).toHaveTextContent(
      'Fotokopi Kampus'
    );
    expect(rejectingClearStorage.clear).toHaveBeenCalledTimes(1);

    // Reopening the manual form must start clean and unlocked (never frozen/uncertain).
    await openManualForm();
    expect(screen.queryByTestId('manual-expense-uncertain-banner')).toBeNull();
    expect(screen.getByTestId('manual-amount-input').props.value).toBe('');
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(true);
    expect(screen.getByTestId('manual-merchant-input').props.value).toBe('');
    expect(errorSpy).not.toHaveBeenCalled();

    await app.unmount();
  });

  it('resets useManualExpenseForm state and calls onSaved + onPendingSubmissionChange(null) even when pendingExpenseStorage.clear() rejects on 201', async () => {
    const onSaved = jest.fn();
    const onPendingSubmissionChange = jest.fn();
    const rejectingClearStorage: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockRejectedValue(new Error('Clear exploded')),
    };
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    const hook = await renderHook(() =>
      useManualExpenseForm({
        apiUrl: FAKE_API_URL,
        authToken: FAKE_TOKEN_A,
        accountKey: 'acct:test',
        pendingExpenseStorage: rejectingClearStorage,
        createExpense: (options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock }),
        createRequestId: () => FAKE_REQUEST_ID_1,
        getTodayLocalDate: () => '2026-12-29',
        onSaved,
        onPendingSubmissionChange,
      })
    );

    await act(async () => {
      hook.result.current.setAmountText('25000');
      hook.result.current.setMerchant('Fotokopi Kampus');
    });

    await act(async () => {
      await hook.result.current.submit();
    });

    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(SAMPLE_SAVED_EXPENSE);
    expect(onPendingSubmissionChange).toHaveBeenLastCalledWith(null);
    expect(hook.result.current.submissionStatus).toBe('idle');
    expect(hook.result.current.isFormLocked).toBe(false);
    expect(hook.result.current.amountText).toBe('');
    expect(hook.result.current.merchant).toBe('');

    await hook.unmount();
  });

  it('falls back to empty-string overwrite when SecureStore.deleteItemAsync fails after 201 so a full app restart never resurfaces the saved expense as uncertain', async () => {
    let raw: string | null = null;
    const deleteMock = jest.fn(async () => {
      throw new Error('SecureStore delete I/O error');
    });
    const setMock = jest.fn(
      async (
        _key: string,
        value: string,
        _options?: SecureStoreWriteOptions
      ) => {
        raw = value;
      }
    );
    const flakyDeleteStore: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(async () => raw),
      setItemAsync: setMock,
      deleteItemAsync: deleteMock,
    };

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    const firstApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={createPendingManualExpenseStorage(
          flakyDeleteStore
        )}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );

    // Attempt 1 drops -> pending saved to store.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    // Attempt 2 succeeds with 201 -> deleteItemAsync fails, setItemAsync('') fallback overwrites.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();
    expect(deleteMock).toHaveBeenCalledTimes(2);
    expect(raw).toBe('');

    await firstApp.unmount();

    // Cold app restart with a brand-new storage instance reading the same backing store.
    const restartedApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={createPendingManualExpenseStorage(
          flakyDeleteStore
        )}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();

    await openManualForm();
    expect(screen.queryByTestId('manual-expense-uncertain-banner')).toBeNull();
    expect(screen.getByTestId('manual-amount-input').props.value).toBe('');

    await restartedApp.unmount();
  });

  it('retries clearing stale disk storage on AppState change when both deleteItemAsync and setItemAsync fail right after 201 so a later restart stays clean', async () => {
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListeners.push(listener);
        return {
          remove: jest.fn(() => {
            const idx = appStateListeners.indexOf(listener);
            if (idx >= 0) {
              appStateListeners.splice(idx, 1);
            }
          }),
        };
      });

    let raw: string | null = null;
    let shouldFailWrites = false;
    const flakyStore: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(async () => raw),
      setItemAsync: jest.fn(async (_key, value) => {
        if (shouldFailWrites) {
          throw new Error('Transient Keystore write failure');
        }
        raw = value;
      }),
      deleteItemAsync: jest.fn(async () => {
        if (shouldFailWrites) {
          throw new Error('Transient Keystore delete failure');
        }
        raw = null;
      }),
    };

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    const firstApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={createPendingManualExpenseStorage(flakyStore)}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );

    // Attempt 1 drops -> pending persisted to disk.
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    // Both delete and overwrite fail right when 201 returns.
    shouldFailWrites = true;
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();
    expect(raw).not.toBeNull();

    // Keystore recovers, then the app moves to background -> deferred clear wipes disk!
    shouldFailWrites = false;
    await act(async () => {
      for (const listener of [...appStateListeners]) {
        listener('background');
      }
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(raw).toBeNull();
    });

    await firstApp.unmount();

    // Cold app restart with a brand-new storage instance MUST NOT resurface the saved expense.
    const restartedApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={createPendingManualExpenseStorage(flakyStore)}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-pending-manual-card')).toBeNull();

    await restartedApp.unmount();
  });

  it('unlocks form and surfaces validation_error, non-retryable 4xx, and 401 session_expired cleanly even when pendingManualExpenseStorage.clear() rejects', async () => {
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const rejectingClearStorage: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockRejectedValue(new Error('SecureStore clear failed')),
    };

    // Part A: 422 validation_error while clear() rejects -> unlocks form & shows field error.
    const validationFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: { amount: 'Nominal tidak valid.' },
          },
        })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE));

    const appA = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: validationFetch })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={rejectingClearStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-amount-error')).toHaveTextContent(
        'Nominal tidak valid.'
      );
    });
    expect(screen.queryByTestId('manual-expense-uncertain-banner')).toBeNull();
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(true);
    expect(screen.getByTestId('manual-expense-submit-button')).toHaveTextContent(
      'Simpan'
    );

    // Editing and resubmitting mints a fresh request_id and succeeds.
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '15000'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
    });
    expect(
      JSON.parse(String(validationFetch.mock.calls[2][1]?.body)).request_id
    ).toBe(FAKE_REQUEST_ID_2);
    await appA.unmount();

    // Part B: Definitive non-retryable 400 server_error while clear() rejects -> unlocks form & shows error.
    const nonRetryableFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(400, {
          error: {
            code: 'bad_request',
            message: 'Permintaan tidak dapat diproses.',
          },
        })
      );

    const appB = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: nonRetryableFetch })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={rejectingClearStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-form-error')).toHaveTextContent(
        'Permintaan tidak dapat diproses. Periksa kembali isian atau coba lagi.'
      );
    });
    expect(screen.queryByTestId('manual-expense-uncertain-banner')).toBeNull();
    expect(screen.getByTestId('manual-amount-input').props.editable).toBe(true);
    expect(screen.getByTestId('manual-expense-submit-button')).toHaveTextContent(
      'Simpan'
    );
    await appB.unmount();

    // Part C: 401 session_expired while clear() rejects -> still triggers session expiration & LoginScreen.
    const clearStoredSession = jest.fn().mockResolvedValue(true);
    const onSessionExpired = jest.fn();
    const unauthorizedFetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(401, {
          error: {
            code: 'invalid_session',
            message: 'Sesi berakhir. Silakan masuk lagi.',
          },
        })
      );

    const appC = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        clearStoredSession={clearStoredSession}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: unauthorizedFetch })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-29'}
        onSessionExpired={onSessionExpired}
        pendingExpenseStorage={rejectingClearStorage}
      />
    );

    await openManualForm();
    await fireEvent.changeText(
      screen.getByTestId('manual-amount-input'),
      '25000'
    );
    await fireEvent.changeText(
      screen.getByTestId('manual-merchant-input'),
      'Fotokopi Kampus'
    );
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));

    await waitFor(() => {
      expect(screen.getByTestId('login-session-expired-banner')).toBeTruthy();
    });
    expect(onSessionExpired).toHaveBeenCalledWith(
      'Sesi berakhir. Silakan masuk lagi.',
      FAKE_TOKEN_A
    );
    await appC.unmount();
  });

  it('rolls untouched default date forward after midnight during clearPersistedPending on 422 and 409, while preserving a manually typed date', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });

    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    // Part A: Untouched default date rolls forward when midnight passes during
    // clearPersistedPending() after a 422 validation_error.
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 50));

    let resolveClearA: (value: boolean) => void = () => {};
    let notifyClearCalledA: () => void = () => {};
    const clearCalledA = new Promise<void>((resolve) => {
      notifyClearCalledA = resolve;
    });
    const clearMockA = jest.fn(() => {
      notifyClearCalledA();
      return new Promise<boolean>((resolve) => {
        resolveClearA = resolve;
      });
    });
    const storageA: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: clearMockA,
    };
    const fetchMockA = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: { merchant: 'Nama toko tidak valid.' },
          },
        })
      );

    const appA = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMockA })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        pendingExpenseStorage={storageA}
      />
    );

    try {
      await openManualForm();
      expect(screen.getByTestId('manual-date-input').props.value).toBe(
        '2026-12-29'
      );

      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        '25000'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-merchant-input'),
        'Fotokopi Kampus'
      );

      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await act(async () => {
        await clearCalledA;
      });
      expect(clearMockA).toHaveBeenCalledTimes(1);

      // Cross local midnight while clearPersistedPending() is still awaiting.
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });

      // Still locked on old date until clearPersistedPending() finishes.
      expect(screen.getByTestId('manual-date-input').props.value).toBe(
        '2026-12-29'
      );

      await act(async () => {
        resolveClearA(true);
        await flushMicrotasks();
      });

      expect(screen.getByTestId('manual-merchant-error')).toHaveTextContent(
        'Nama toko tidak valid.'
      );
      expect(screen.getByTestId('manual-amount-input').props.editable).toBe(
        true
      );
      expect(screen.getByTestId('manual-date-input').props.value).toBe(
        '2026-12-30'
      );
      expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
        '30 Des 2026'
      );
      expect(
        screen.getByTestId('manual-date-chip-today').props.accessibilityState
          .selected
      ).toBe(true);
      expect(
        screen.getByTestId('manual-date-chip-yesterday').props
          .accessibilityState.selected
      ).toBe(false);
    } finally {
      resolveClearA(true);
      await appA.unmount();
    }

    // Part B: Untouched default date also rolls forward after non-retryable 409.
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 50));

    let resolveClearB: (value: boolean) => void = () => {};
    let notifyClearCalledB: () => void = () => {};
    const clearCalledB = new Promise<void>((resolve) => {
      notifyClearCalledB = resolve;
    });
    const clearMockB = jest.fn(() => {
      notifyClearCalledB();
      return new Promise<boolean>((resolve) => {
        resolveClearB = resolve;
      });
    });
    const storageB: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: clearMockB,
    };
    const fetchMockB = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(409, {
          error: {
            code: 'conflict',
            message: 'Permintaan tidak dapat diproses.',
          },
        })
      );

    const appB = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMockB })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        pendingExpenseStorage={storageB}
      />
    );

    try {
      await openManualForm();
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        '25000'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-merchant-input'),
        'Fotokopi Kampus'
      );
      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await act(async () => {
        await clearCalledB;
      });
      expect(clearMockB).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      await act(async () => {
        resolveClearB(true);
        await flushMicrotasks();
      });

      expect(screen.getByTestId('manual-expense-form-error')).toBeTruthy();
      expect(screen.getByTestId('manual-amount-input').props.editable).toBe(
        true
      );
      expect(screen.getByTestId('manual-date-input').props.value).toBe(
        '2026-12-30'
      );
      expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
        '30 Des 2026'
      );
    } finally {
      resolveClearB(true);
      await appB.unmount();
    }

    // Part C: Manually typed date equal to yesterday MUST stay on the typed date.
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 50));

    let resolveClearC: (value: boolean) => void = () => {};
    let notifyClearCalledC: () => void = () => {};
    const clearCalledC = new Promise<void>((resolve) => {
      notifyClearCalledC = resolve;
    });
    const clearMockC = jest.fn(() => {
      notifyClearCalledC();
      return new Promise<boolean>((resolve) => {
        resolveClearC = resolve;
      });
    });
    const storageC: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: jest.fn().mockResolvedValue(undefined),
      clear: clearMockC,
    };
    const fetchMockC = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: { merchant: 'Nama toko tidak valid.' },
          },
        })
      );

    const appC = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMockC })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        pendingExpenseStorage={storageC}
      />
    );

    try {
      await openManualForm();
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        '25000'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-merchant-input'),
        'Fotokopi Kampus'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-date-input'),
        '2026-12-29'
      );

      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await act(async () => {
        await clearCalledC;
      });
      expect(clearMockC).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      await act(async () => {
        resolveClearC(true);
        await flushMicrotasks();
      });

      expect(screen.getByTestId('manual-merchant-error')).toHaveTextContent(
        'Nama toko tidak valid.'
      );
      expect(screen.getByTestId('manual-date-input').props.value).toBe(
        '2026-12-29'
      );
      expect(screen.getByTestId('manual-date-helper')).toHaveTextContent(
        '29 Des 2026'
      );
      expect(
        screen.getByTestId('manual-date-chip-yesterday').props
          .accessibilityState.selected
      ).toBe(true);
      expect(
        screen.getByTestId('manual-date-chip-today').props.accessibilityState
          .selected
      ).toBe(false);
    } finally {
      resolveClearC(true);
      await appC.unmount();
    }
  });

  it('keeps the submit and edit lock held while clearPersistedPending is still pending after 201 and 422', async () => {
    // Part A: 201 saved -> clearPersistedPending() is pending.
    let resolveClear201: (value: boolean) => void = () => {};
    const clearMock201 = jest
      .fn<Promise<boolean>, []>()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveClear201 = resolve;
          })
      )
      .mockResolvedValue(true);
    const saveMock201 = jest.fn().mockResolvedValue(undefined);
    const storage201: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: saveMock201,
      clear: clearMock201,
    };
    const createExpense201 = jest
      .fn<
        ReturnType<typeof createManualExpense>,
        Parameters<typeof createManualExpense>
      >()
      .mockResolvedValueOnce({
        kind: 'saved',
        expense: SAMPLE_SAVED_EXPENSE,
      });
    const onSaved = jest.fn();

    const hook201 = await renderHook(() =>
      useManualExpenseForm({
        apiUrl: FAKE_API_URL,
        authToken: FAKE_TOKEN_A,
        accountKey: 'acct:test',
        pendingExpenseStorage: storage201,
        createExpense: createExpense201,
        createRequestId: () => FAKE_REQUEST_ID_1,
        getTodayLocalDate: () => '2026-12-29',
        onSaved,
      })
    );

    try {
      await act(async () => {
        hook201.result.current.setAmountText('25000');
        hook201.result.current.setMerchant('Fotokopi Kampus');
      });

      let firstSubmit201: Promise<void> | null = null;
      await act(async () => {
        firstSubmit201 = hook201.result.current.submit();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(clearMock201).toHaveBeenCalledTimes(1);
      });

      // Attempt edits and a second submit while clearPersistedPending() is still pending.
      await act(async () => {
        hook201.result.current.setAmountText('99000');
        hook201.result.current.setMerchant('Toko Lain');
        hook201.result.current.setSpentOn('2026-12-20');
        await hook201.result.current.submit();
      });

      expect(createExpense201).toHaveBeenCalledTimes(1);
      expect(saveMock201).toHaveBeenCalledTimes(1);
      expect(hook201.result.current.amountText).toBe('25.000');
      expect(hook201.result.current.merchant).toBe('Fotokopi Kampus');
      expect(hook201.result.current.spentOn).toBe('2026-12-29');

      await act(async () => {
        resolveClear201(true);
        await firstSubmit201;
      });

      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(hook201.result.current.submissionStatus).toBe('idle');
    } finally {
      resolveClear201(true);
      await hook201.unmount();
    }

    // Part B: 422 validation_error -> clearPersistedPending() is pending.
    let resolveClear422: (value: boolean) => void = () => {};
    const clearMock422 = jest
      .fn<Promise<boolean>, []>()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveClear422 = resolve;
          })
      )
      .mockResolvedValue(true);
    const saveMock422 = jest.fn().mockResolvedValue(undefined);
    const storage422: PendingManualExpenseStorage = {
      load: jest.fn().mockResolvedValue({ ok: true, payload: null }),
      save: saveMock422,
      clear: clearMock422,
    };
    const createExpense422 = jest
      .fn<
        ReturnType<typeof createManualExpense>,
        Parameters<typeof createManualExpense>
      >()
      .mockResolvedValueOnce({
        kind: 'validation_error',
        status: 422,
        code: 'validation_error',
        message: 'Ada isian yang perlu diperbaiki.',
        fieldErrors: { merchant: 'Nama toko tidak valid.' },
      })
      .mockResolvedValueOnce({
        kind: 'saved',
        expense: SAMPLE_SAVED_EXPENSE,
      });
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const hook422 = await renderHook(() =>
      useManualExpenseForm({
        apiUrl: FAKE_API_URL,
        authToken: FAKE_TOKEN_A,
        accountKey: 'acct:test',
        pendingExpenseStorage: storage422,
        createExpense: createExpense422,
        createRequestId: createIdMock,
        getTodayLocalDate: () => '2026-12-29',
      })
    );

    try {
      await act(async () => {
        hook422.result.current.setAmountText('25000');
        hook422.result.current.setMerchant('Fotokopi Kampus');
      });

      let firstSubmit422: Promise<void> | null = null;
      await act(async () => {
        firstSubmit422 = hook422.result.current.submit();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(clearMock422).toHaveBeenCalledTimes(1);
      });

      // Attempt edits and a second submit while clearPersistedPending() is still pending.
      await act(async () => {
        hook422.result.current.setAmountText('77000');
        hook422.result.current.setMerchant('Warung Baru');
        hook422.result.current.setSpentOn('2026-12-21');
        await hook422.result.current.submit();
      });

      expect(createExpense422).toHaveBeenCalledTimes(1);
      expect(saveMock422).toHaveBeenCalledTimes(1);
      expect(hook422.result.current.amountText).toBe('25.000');
      expect(hook422.result.current.merchant).toBe('Fotokopi Kampus');
      expect(hook422.result.current.spentOn).toBe('2026-12-29');

      await act(async () => {
        resolveClear422(true);
        await firstSubmit422;
      });

      expect(hook422.result.current.submissionStatus).toBe('idle');
      expect(hook422.result.current.fieldErrors.merchant).toBe(
        'Nama toko tidak valid.'
      );

      // Once unlocked, editing and resubmitting succeeds with a fresh request_id.
      await act(async () => {
        hook422.result.current.setMerchant('Warung Baru');
      });
      expect(hook422.result.current.merchant).toBe('Warung Baru');

      await act(async () => {
        await hook422.result.current.submit();
      });
      expect(createExpense422).toHaveBeenCalledTimes(2);
      expect(createExpense422.mock.calls[1][0].payload.request_id).toBe(
        FAKE_REQUEST_ID_2
      );
    } finally {
      resolveClear422(true);
      await hook422.unmount();
    }
  });

  it('enqueues AppState clear retry synchronously before a same-tick Simpan save so the new pending expense is not wiped', async () => {
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListeners.push(listener);
        return {
          remove: jest.fn(() => {
            const idx = appStateListeners.indexOf(listener);
            if (idx >= 0) {
              appStateListeners.splice(idx, 1);
            }
          }),
        };
      });

    let raw: string | null = null;
    let shouldFailWrites = false;
    const flakyStore: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(async () => raw),
      setItemAsync: jest.fn(async (_key, value) => {
        if (shouldFailWrites) {
          throw new Error('Transient Keystore write failure');
        }
        raw = value;
      }),
      deleteItemAsync: jest.fn(async () => {
        if (shouldFailWrites) {
          throw new Error('Transient Keystore delete failure');
        }
        raw = null;
      }),
    };

    const baseStorage = createPendingManualExpenseStorage(flakyStore);
    const writeCallOrder: string[] = [];
    const observedStorage: PendingManualExpenseStorage = {
      load: (accountKey, options) => baseStorage.load(accountKey, options),
      save: (accountKey, payload) => {
        writeCallOrder.push(`save:${payload.request_id}`);
        return baseStorage.save(accountKey, payload);
      },
      clear: () => {
        writeCallOrder.push('clear');
        return baseStorage.clear();
      },
    };

    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE))
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={observedStorage}
      />
    );

    try {
      // Expense 1 drops -> saved to disk -> retry gets 201 while Keystore fails clear().
      await openManualForm();
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        '25000'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-merchant-input'),
        'Fotokopi Kampus'
      );
      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await waitFor(() => {
        expect(
          screen.getByTestId('manual-expense-uncertain-banner')
        ).toBeTruthy();
      });

      shouldFailWrites = true;
      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await waitFor(() => {
        expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
      });
      expect(raw).not.toBeNull();

      // Keystore recovers; user opens manual form for Expense 2.
      shouldFailWrites = false;
      writeCallOrder.length = 0;

      await openManualForm();
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        '40000'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-merchant-input'),
        'Kantin Teknik'
      );

      // AppState fires 'active' immediately before Simpan in the exact same synchronous tick.
      const submitButton = screen.getByTestId('manual-expense-submit-button');
      await act(async () => {
        for (const listener of [...appStateListeners]) {
          listener('active');
        }
        await fireEvent.press(submitButton);
      });

      await waitFor(() => {
        expect(
          screen.getByTestId('manual-expense-uncertain-banner')
        ).toBeTruthy();
      });

      // Clear MUST have been enqueued synchronously BEFORE the new save!
      expect(writeCallOrder).toEqual(['clear', `save:${FAKE_REQUEST_ID_2}`]);
      expect(raw).not.toBeNull();
      expect(JSON.parse(String(raw)).payload).toEqual({
        request_id: FAKE_REQUEST_ID_2,
        amount: 40000,
        merchant: 'Kantin Teknik',
        spent_on: '2026-12-29',
      });
    } finally {
      await app.unmount();
    }
  });

  it('skips AppState clear retry while a new pending save is already in flight', async () => {
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListeners.push(listener);
        return {
          remove: jest.fn(() => {
            const idx = appStateListeners.indexOf(listener);
            if (idx >= 0) {
              appStateListeners.splice(idx, 1);
            }
          }),
        };
      });

    let raw: string | null = null;
    let shouldFailWrites = false;
    let holdNextSetItem = false;
    let releaseHeldSetItem: () => void = () => {};
    let setItemEntered = false;

    const flakyStore: SecureStoreAdapter = {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 5,
      getItemAsync: jest.fn(async () => raw),
      setItemAsync: jest.fn(async (_key, value) => {
        if (shouldFailWrites) {
          throw new Error('Transient Keystore write failure');
        }
        if (holdNextSetItem) {
          holdNextSetItem = false;
          setItemEntered = true;
          await new Promise<void>((resolve) => {
            releaseHeldSetItem = resolve;
          });
        }
        raw = value;
      }),
      deleteItemAsync: jest.fn(async () => {
        if (shouldFailWrites) {
          throw new Error('Transient Keystore delete failure');
        }
        raw = null;
      }),
    };

    const baseStorage = createPendingManualExpenseStorage(flakyStore);
    const clearSpy = jest.fn(() => baseStorage.clear());
    const observedStorage: PendingManualExpenseStorage = {
      load: (accountKey, options) => baseStorage.load(accountKey, options),
      save: (accountKey, payload) => baseStorage.save(accountKey, payload),
      clear: clearSpy,
    };

    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAMPLE_SAVED_EXPENSE))
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    const app = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-29'}
        pendingExpenseStorage={observedStorage}
      />
    );

    try {
      // Expense 1 fails then succeeds with 201 while clear() fails -> isPendingClearRetryNeeded = true.
      await openManualForm();
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        '25000'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-merchant-input'),
        'Fotokopi Kampus'
      );
      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await waitFor(() => {
        expect(
          screen.getByTestId('manual-expense-uncertain-banner')
        ).toBeTruthy();
      });

      shouldFailWrites = true;
      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await waitFor(() => {
        expect(screen.getByTestId('manual-expense-saved-card')).toBeTruthy();
      });
      expect(clearSpy).toHaveBeenCalledTimes(1);

      // Keystore recovers, hold Expense 2's save() in flight before POST fires.
      shouldFailWrites = false;
      holdNextSetItem = true;

      await openManualForm();
      await fireEvent.changeText(
        screen.getByTestId('manual-amount-input'),
        '40000'
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-merchant-input'),
        'Kantin Teknik'
      );

      await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
      await waitFor(() => {
        expect(setItemEntered).toBe(true);
      });

      // AppState fires both 'active' and 'background' while save() is still in flight.
      await act(async () => {
        for (const listener of [...appStateListeners]) {
          listener('active');
          listener('background');
        }
        await Promise.resolve();
        await Promise.resolve();
      });

      // inFlightPendingSaveCountRef guard MUST prevent clear() from being invoked.
      expect(clearSpy).toHaveBeenCalledTimes(1);

      // Release the held save -> POST fails with network error -> Expense 2 stays persisted on disk.
      await act(async () => {
        releaseHeldSetItem();
      });

      await waitFor(() => {
        expect(
          screen.getByTestId('manual-expense-uncertain-banner')
        ).toBeTruthy();
      });

      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(raw).not.toBeNull();
      expect(JSON.parse(String(raw)).payload).toEqual({
        request_id: FAKE_REQUEST_ID_2,
        amount: 40000,
        merchant: 'Kantin Teknik',
        spent_on: '2026-12-29',
      });
    } finally {
      releaseHeldSetItem();
      await app.unmount();
    }
  });
});
