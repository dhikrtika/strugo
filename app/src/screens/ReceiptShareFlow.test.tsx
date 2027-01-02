import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { type ShareIntent } from 'expo-share-intent';

import { StrugoApp } from '../../App';
import { useReceiptShareFlow } from '../hooks/useReceiptShareFlow';
import {
  createManualExpense,
  type CreateManualExpensePayload,
  type ManualExpenseRecord,
} from '../services/expenseApi';
import { type PendingManualExpenseStorage } from '../services/pendingManualExpenseStorage';
import {
  submitReceiptText,
  type ExpenseRecord,
  type FetchLike,
} from '../services/strukApi';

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

const FAKE_IMAGE_URI =
  'file:///data/user/0/com.strugo.app/cache/fake-qris-receipt.jpg';
const FAKE_IMAGE_URI_2 =
  'file:///data/user/0/com.strugo.app/cache/fake-qris-receipt-2.jpg';
const FAKE_IMAGE_URI_3 =
  'file:///data/user/0/com.strugo.app/cache/fake-qris-receipt-3.jpg';
const FAKE_IMAGE_URI_4 =
  'file:///data/user/0/com.strugo.app/cache/fake-qris-receipt-4.jpg';
const ISOLATED_IMAGE_URI_2 =
  'file:///data/user/0/com.strugo.app/cache/strugo-queued-second.jpg';
const ISOLATED_IMAGE_URI_3 =
  'file:///data/user/0/com.strugo.app/cache/strugo-queued-third.jpg';
const FAKE_RECEIPT_TEXT =
  'PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000';
const FAKE_RECEIPT_TEXT_2 =
  'PEMBAYARAN QRIS BERHASIL\nKOPI KAMPUS\n28 Des 2026 15:00 WIB\nTotal Rp18.000';
const FAKE_TOKEN_A = 'sample-session-token-account-a';
const FAKE_TOKEN_B = 'sample-session-token-account-b';
const FAKE_REQUEST_ID_1 = '7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10';
const FAKE_REQUEST_ID_2 = 'b1c2d3e4-5f6a-4b7c-8d9e-0f1a2b3c4d5e';

const SAVED_EXPENSE: ExpenseRecord = {
  id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
  amount: 25000,
  merchant: 'WARUNG BU SARI',
  spent_on: '2026-12-28',
  source: 'receipt',
  created_at: '2026-12-28T05:15:30Z',
};

const SAVED_EXPENSE_2: ExpenseRecord = {
  id: '8a9b0c1d-2e3f-4a5b-9c8d-7e6f5a4b3c2d',
  amount: 18000,
  merchant: 'KOPI KAMPUS',
  spent_on: '2026-12-28',
  source: 'receipt',
  created_at: '2026-12-28T08:00:00Z',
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
        size: 84000,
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

describe('Receipt Share -> OCR -> Submit flow', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8000';
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(),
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

  it('runs OCR on-device, deletes the cached copy, sends only plain text, logs nothing, and renders 201 result', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    expect(extractTextMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(mockShareState.resetShareIntent).toHaveBeenCalledTimes(1);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    const serializedBody = String(init?.body ?? '');
    expect(url).toBe('http://10.0.2.2:8000/v1/receipts');
    expect(serializedBody).not.toContain(FAKE_IMAGE_URI);
    expect(serializedBody).not.toContain('file://');
    expect(JSON.parse(serializedBody)).toEqual({
      request_id: FAKE_REQUEST_ID_1,
      text: FAKE_RECEIPT_TEXT,
      today: '2026-12-28',
      allow_duplicate: false,
    });

    expect(screen.getByText('Pengeluaran tersimpan')).toBeTruthy();
    expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
      'WARUNG BU SARI'
    );
    expect(screen.getByTestId('saved-amount')).toHaveTextContent('Rp25.000');
    expect(screen.getByTestId('saved-date')).toHaveTextContent('28 Des 2026');

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('cleans up the cached image on OCR failure, signed-out exit, and unmount', async () => {
    const cleanupOnOcrError = jest.fn().mockResolvedValue(true);
    const failedExtractMock = jest
      .fn()
      .mockRejectedValue(new Error('ocr crash'));

    const firstRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={failedExtractMock}
        cleanupCachedImage={cleanupOnOcrError}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });
    expect(cleanupOnOcrError).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    await firstRender.unmount();

    // Signed-out exit must delete cached copy and show re-share instruction.
    const cleanupOnSignedOut = jest.fn().mockResolvedValue(true);
    const extractMock = jest.fn();
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();

    const secondRender = await render(
      <StrugoApp
        authToken={null}
        extractText={extractMock}
        cleanupCachedImage={cleanupOnSignedOut}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-auth-required')).toBeTruthy();
    });
    expect(screen.getByTestId('auth-required-message')).toHaveTextContent(
      'Masuk dulu untuk menyimpan struk. Setelah masuk, bagikan ulang struk ini ke Strugo.'
    );
    expect(cleanupOnSignedOut).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(extractMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    await secondRender.unmount();

    // Unmount while OCR is still pending must clean up cached copy.
    const cleanupOnUnmount = jest.fn().mockResolvedValue(true);
    const pendingExtractMock = jest
      .fn()
      .mockImplementation(() => new Promise<string>(() => {}));

    const thirdRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={pendingExtractMock}
        cleanupCachedImage={cleanupOnUnmount}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });
    expect(cleanupOnUnmount).not.toHaveBeenCalled();

    await thirdRender.unmount();
    expect(cleanupOnUnmount).toHaveBeenCalledWith(FAKE_IMAGE_URI);
  });

  it('opens manual fallback without calling the server when OCR returns whitespace-only text', async () => {
    const extractTextMock = jest.fn().mockResolvedValue('   \n\t  ');
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();
    const onOpenManualInput = jest.fn();

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        onOpenManualInput={onOpenManualInput}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onOpenManualInput).toHaveBeenCalledWith('ocr_empty');
  });

  it('opens manual fallback without calling the server when OCR text exceeds 10000 characters', async () => {
    const amountLine = '\nTotal Rp25.000';
    const oversizedReceiptText = `${'A'.repeat(10000 - '\nTotal Rp25'.length)}${amountLine}`;
    expect(Array.from(oversizedReceiptText)).toHaveLength(10004);

    const extractTextMock = jest.fn().mockResolvedValue(oversizedReceiptText);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();
    const submitReceiptMock = jest.fn((options) =>
      submitReceiptText({ ...options, fetchImpl: fetchMock })
    );
    const onOpenManualInput = jest.fn();

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={submitReceiptMock}
        onOpenManualInput={onOpenManualInput}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(submitReceiptMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onOpenManualInput).toHaveBeenCalledWith('ocr_too_long');
    expect(screen.getByTestId('manual-fallback-message')).toHaveTextContent(
      /terlalu panjang/i
    );
    expect(screen.getByTestId('manual-fallback-open-button')).toBeTruthy();
  });

  it('counts Unicode code points for the 10000-character limit so 10000 emojis submit while 10001 emojis fall back to manual input', async () => {
    const tenThousandEmojis = '😀'.repeat(10000);
    expect(tenThousandEmojis.length).toBe(20000);
    expect(Array.from(tenThousandEmojis)).toHaveLength(10000);

    const acceptedExtractMock = jest.fn().mockResolvedValue(tenThousandEmojis);
    const acceptedCleanupMock = jest.fn().mockResolvedValue(true);
    const acceptedFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAVED_EXPENSE));

    const acceptedRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={acceptedExtractMock}
        cleanupCachedImage={acceptedCleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: acceptedFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(acceptedCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(acceptedFetchMock).toHaveBeenCalledTimes(1);
    const sentBody = JSON.parse(
      String(acceptedFetchMock.mock.calls[0][1]?.body)
    );
    expect(sentBody.text).toBe(tenThousandEmojis);
    await acceptedRender.unmount();

    const tooManyEmojis = '😀'.repeat(10001);
    expect(Array.from(tooManyEmojis)).toHaveLength(10001);

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const rejectedExtractMock = jest.fn().mockResolvedValue(tooManyEmojis);
    const rejectedCleanupMock = jest.fn().mockResolvedValue(true);
    const rejectedFetchMock = jest.fn<
      ReturnType<FetchLike>,
      Parameters<FetchLike>
    >();
    const rejectedSubmitMock = jest.fn((options) =>
      submitReceiptText({ ...options, fetchImpl: rejectedFetchMock })
    );
    const onOpenManualInput = jest.fn();

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={rejectedExtractMock}
        cleanupCachedImage={rejectedCleanupMock}
        submitReceipt={rejectedSubmitMock}
        onOpenManualInput={onOpenManualInput}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });
    expect(rejectedCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    expect(rejectedSubmitMock).not.toHaveBeenCalled();
    expect(rejectedFetchMock).not.toHaveBeenCalled();
    expect(onOpenManualInput).toHaveBeenCalledWith('ocr_too_long');
  });

  it('handles 409 duplicate cancel without resending and confirm with allow_duplicate true', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: SAVED_EXPENSE,
        })
      );

    const cancelRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-duplicate')).toBeTruthy();
    });

    expect(screen.getByText('Pengeluaran mirip sudah tercatat')).toBeTruthy();
    expect(screen.getByTestId('duplicate-preview')).toBeTruthy();
    expect(screen.getByTestId('duplicate-merchant')).toHaveTextContent(
      'WARUNG BU SARI'
    );
    expect(screen.getByTestId('duplicate-amount')).toHaveTextContent(
      'Rp25.000'
    );
    expect(screen.getByTestId('duplicate-date')).toHaveTextContent(
      '28 Des 2026'
    );

    mockShareState = {
      ...mockShareState,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
    };

    await fireEvent.press(screen.getByTestId('duplicate-cancel-button'));

    await waitFor(() => {
      expect(screen.getByTestId('api-url-status')).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await cancelRender.unmount();

    // Now test confirming duplicate -> sends same payload with allow_duplicate: true.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(),
      resetShareIntent: jest.fn(),
      error: null,
    };
    const confirmFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: SAVED_EXPENSE,
        })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: confirmFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-duplicate')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('duplicate-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    expect(confirmFetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(confirmFetchMock.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(
      String(confirmFetchMock.mock.calls[1][1]?.body)
    );
    expect(firstBody.allow_duplicate).toBe(false);
    expect(secondBody).toEqual({ ...firstBody, allow_duplicate: true });
    expect(secondBody.request_id).toBe(FAKE_REQUEST_ID_1);
  });

  it('opens manual fallback on 422 amount_not_found and shows definitive non-saved heading without retry on 422 non-text validation errors', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const onOpenManualInput = jest.fn();
    const amountFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            code: 'amount_not_found',
            message: 'Nominal tidak terbaca. Isi sendiri, ya.',
          },
        })
      );

    const firstRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: amountFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
        onOpenManualInput={onOpenManualInput}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });
    expect(onOpenManualInput).toHaveBeenCalledWith('amount_not_found');
    await firstRender.unmount();

    // Non-text 422 must NOT offer retry and shows the definitive non-saved heading.
    const validationFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(422, {
          error: {
            code: 'validation_error',
            message: 'Ada isian yang perlu diperbaiki.',
            fields: {
              today: 'Tanggal tidak valid.',
            },
          },
        })
      );

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: validationFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-error-title')).toHaveTextContent(
      'Struk tidak dapat disimpan'
    );
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      'Tanggal tidak valid.'
    );
    expect(screen.queryByTestId('receipt-retry-button')).toBeNull();
  });

  it('shows neutral "Belum pasti tersimpan" heading on timeout and retries with the exact same request_id', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('AbortError'));
            });
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        requestTimeoutMs={30}
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });

    expect(screen.getByText('Belum pasti tersimpan')).toBeTruthy();
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      /mungkin sudah tersimpan atau belum/
    );

    await fireEvent.press(screen.getByTestId('receipt-retry-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retryBody.request_id).toBe(FAKE_REQUEST_ID_1);
    expect(retryBody).toEqual(firstBody);
  });

  it('shows neutral "Belum pasti tersimpan" heading on network drop and retries with the exact same request_id', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });

    expect(screen.getByText('Belum pasti tersimpan')).toBeTruthy();
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      /mungkin sudah tersimpan atau belum/
    );

    await fireEvent.press(screen.getByTestId('receipt-retry-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retryBody.request_id).toBe(FAKE_REQUEST_ID_1);
    expect(retryBody).toEqual(firstBody);
  });

  it('shows neutral "Belum pasti tersimpan" heading on unreadable 201 response and retries with the exact same request_id', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const unreadable201Response = {
      status: 201,
      ok: true,
      text: jest.fn().mockResolvedValue('{truncated json'),
      json: jest
        .fn()
        .mockRejectedValue(new SyntaxError('Unexpected end of JSON input')),
    } as unknown as Response;

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(unreadable201Response)
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });

    expect(screen.getByText('Belum pasti tersimpan')).toBeTruthy();
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      /mungkin sudah tersimpan/
    );

    await fireEvent.press(screen.getByTestId('receipt-retry-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retryBody.request_id).toBe(FAKE_REQUEST_ID_1);
    expect(retryBody).toEqual(firstBody);
  });

  it('ignores duplicate deliveries of the same Share event but processes intentional re-shares with a fresh UUID', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAVED_EXPENSE));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Duplicate delivery of the exact same active Share event (e.g. activity recreation).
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
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Reset share intent to false, then simulate an intentional new share of the same image path.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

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
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(firstBody.request_id).toBe(FAKE_REQUEST_ID_1);
    expect(secondBody.request_id).toBe(FAKE_REQUEST_ID_2);
  });

  it('clears a failed receipt flow when switching accounts or signing out so it can never be retried under another account token', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-retry-button')).toBeTruthy();

    // Clear active share intent and switch from Account A to Account B.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };

    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_B}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('api-url-status')).toBeTruthy();
    });
    expect(screen.queryByTestId('receipt-error')).toBeNull();
    expect(screen.queryByTestId('receipt-retry-button')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('blocks double-tapping confirmDuplicate and retry while a submission is in flight', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);

    // Part A: Simultaneous double-tap on confirmDuplicate triggers only one confirm request.
    let resolveConfirm: ((res: Response) => void) | null = null;
    const duplicateFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: SAVED_EXPENSE,
        })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveConfirm = resolve;
          })
      );

    const dupHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: extractTextMock,
        cleanupCachedImage: jest.fn().mockResolvedValue(true),
        submitReceipt: (options) =>
          submitReceiptText({ ...options, fetchImpl: duplicateFetchMock }),
        createRequestId: () => FAKE_REQUEST_ID_1,
        getTodayLocalDate: () => '2026-12-28',
      })
    );

    await act(async () => {
      await dupHook.result.current.processSharedImage(FAKE_IMAGE_URI);
    });
    expect(dupHook.result.current.state.status).toBe('duplicate');

    const duplicateFlowId =
      dupHook.result.current.state.status === 'duplicate'
        ? dupHook.result.current.state.flowId
        : -1;

    let firstConfirmPromise: Promise<void> | undefined;
    let secondConfirmPromise: Promise<void> | undefined;
    await act(async () => {
      firstConfirmPromise =
        dupHook.result.current.confirmDuplicate(duplicateFlowId);
      secondConfirmPromise =
        dupHook.result.current.confirmDuplicate(duplicateFlowId);
      await Promise.resolve();
    });

    expect(duplicateFetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveConfirm?.(createJsonResponse(201, SAVED_EXPENSE));
      await Promise.all([firstConfirmPromise, secondConfirmPromise]);
    });

    expect(dupHook.result.current.state.status).toBe('saved');
    await dupHook.unmount();

    // Part B: Simultaneous double-tap on retry triggers only one retry request.
    let resolveRetry: ((res: Response) => void) | null = null;
    const retryFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRetry = resolve;
          })
      );

    const retryHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: extractTextMock,
        cleanupCachedImage: jest.fn().mockResolvedValue(true),
        submitReceipt: (options) =>
          submitReceiptText({ ...options, fetchImpl: retryFetchMock }),
        createRequestId: () => FAKE_REQUEST_ID_1,
        getTodayLocalDate: () => '2026-12-28',
      })
    );

    await act(async () => {
      await retryHook.result.current.processSharedImage(FAKE_IMAGE_URI);
    });
    expect(retryHook.result.current.state.status).toBe('error');

    const errorFlowId =
      retryHook.result.current.state.status === 'error'
        ? retryHook.result.current.state.flowId
        : -1;

    let firstRetryPromise: Promise<void> | undefined;
    let secondRetryPromise: Promise<void> | undefined;
    await act(async () => {
      firstRetryPromise = retryHook.result.current.retry(errorFlowId);
      secondRetryPromise = retryHook.result.current.retry(errorFlowId);
      await Promise.resolve();
    });

    expect(retryFetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveRetry?.(createJsonResponse(201, SAVED_EXPENSE));
      await Promise.all([firstRetryPromise, secondRetryPromise]);
    });

    expect(retryHook.result.current.state.status).toBe('saved');
    await retryHook.unmount();
  });

  it('ignores stale cancelDuplicate calls from an earlier receipt flow or non-duplicate state', async () => {
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: SAVED_EXPENSE,
        })
      )
      .mockResolvedValueOnce(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: SAVED_EXPENSE_2,
        })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const hook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: extractTextMock,
        cleanupCachedImage: jest.fn().mockResolvedValue(true),
        submitReceipt: (options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock }),
        createRequestId: () => FAKE_REQUEST_ID_1,
        getTodayLocalDate: () => '2026-12-28',
      })
    );

    // Receipt 1 reaches duplicate state.
    await act(async () => {
      await hook.result.current.processSharedImage(FAKE_IMAGE_URI);
    });
    expect(hook.result.current.state.status).toBe('duplicate');
    const firstFlowId =
      hook.result.current.state.status === 'duplicate'
        ? hook.result.current.state.flowId
        : -1;

    // Receipt 2 starts and reaches its own duplicate state with a newer flowId.
    await act(async () => {
      await hook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
    });
    expect(hook.result.current.state.status).toBe('duplicate');
    const secondFlowId =
      hook.result.current.state.status === 'duplicate'
        ? hook.result.current.state.flowId
        : -1;
    expect(secondFlowId).toBeGreaterThan(firstFlowId);

    // Stale cancel from Receipt 1 must NOT dismiss Receipt 2.
    await act(async () => {
      hook.result.current.cancelDuplicate(firstFlowId);
    });
    expect(hook.result.current.state.status).toBe('duplicate');
    if (hook.result.current.state.status === 'duplicate') {
      expect(hook.result.current.state.flowId).toBe(secondFlowId);
      expect(hook.result.current.state.existingExpense.merchant).toBe(
        'KOPI KAMPUS'
      );
    }

    // Receipt 3 saves cleanly; calling cancelDuplicate in saved state must be ignored.
    await act(async () => {
      await hook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
    });
    expect(hook.result.current.state.status).toBe('saved');
    const savedFlowId =
      hook.result.current.state.status === 'saved'
        ? hook.result.current.state.flowId
        : -1;

    await act(async () => {
      hook.result.current.cancelDuplicate(savedFlowId);
      hook.result.current.cancelDuplicate();
    });
    expect(hook.result.current.state.status).toBe('saved');
    await hook.unmount();
  });

  it('ignores stale out-of-order responses from an earlier cancelled receipt after a newer receipt starts', async () => {
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);

    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const hook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: extractTextMock,
        cleanupCachedImage: jest.fn().mockResolvedValue(true),
        submitReceipt: (options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock }),
        createRequestId: createIdMock,
        getTodayLocalDate: () => '2026-12-28',
      })
    );

    let firstPromise: Promise<void> | undefined;
    await act(async () => {
      firstPromise = hook.result.current.processSharedImage(FAKE_IMAGE_URI);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(hook.result.current.state.status).toBe('submitting');

    // Explicitly reset Receipt 1, then start Receipt 2.
    await act(async () => {
      hook.result.current.reset();
    });
    await act(async () => {
      await hook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
    });

    expect(hook.result.current.state.status).toBe('saved');
    if (hook.result.current.state.status === 'saved') {
      expect(hook.result.current.state.expense.merchant).toBe('KOPI KAMPUS');
      expect(hook.result.current.state.expense.amount).toBe(18000);
    }

    // Late error response for Receipt 1 arrives after Receipt 2 succeeded.
    await act(async () => {
      resolveFirstFetch?.(
        createJsonResponse(500, {
          error: {
            code: 'server_error',
            message: 'Server error from stale Receipt 1',
          },
        })
      );
      await firstPromise;
    });

    // Receipt 2 saved state must remain untouched.
    expect(hook.result.current.state.status).toBe('saved');
    if (hook.result.current.state.status === 'saved') {
      expect(hook.result.current.state.expense.merchant).toBe('KOPI KAMPUS');
    }
    await hook.unmount();
  });

  it('invokes onSessionExpired on 401 invalid_session, clears stored session, returns to login, and cleans up non-image shared files', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const onSessionExpired = jest.fn();
    const clearStoredSession = jest.fn().mockResolvedValue(undefined);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            code: 'invalid_session',
            message: 'Sesi berakhir. Silakan masuk lagi.',
          },
        })
      );

    const authRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        clearStoredSession={clearStoredSession}
        extractText={extractTextMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
        onSessionExpired={onSessionExpired}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-session-expired-banner')).toBeTruthy();
    });
    expect(screen.getByTestId('login-session-expired-banner')).toHaveTextContent(
      'Sesi berakhir. Masuk lagi untuk melanjutkan.'
    );
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).toHaveBeenCalledWith(
      'Sesi berakhir. Silakan masuk lagi.',
      FAKE_TOKEN_A
    );
    await authRender.unmount();

    // Non-image file share must still clean up any cached file.
    const cachedPdfUri = 'file:///data/user/0/com.strugo.app/cache/invoice.pdf';
    const cleanupNonImage = jest.fn().mockResolvedValue(true);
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
            fileName: 'invoice.pdf',
            size: 4096,
            width: null,
            height: null,
            duration: null,
          },
        ],
      },
      resetShareIntent: jest.fn(),
      error: null,
    };

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={jest.fn()}
        cleanupCachedImage={cleanupNonImage}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-error-title')).toHaveTextContent(
      'Struk tidak dapat disimpan'
    );
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      /Hanya gambar struk/i
    );
    expect(cleanupNonImage).toHaveBeenCalledWith(cachedPdfUri);
  });

  it('queues a second shared receipt while the first is in reading_ocr, isolates it, preserves the first result with a notice, and processes the second after closing the first', async () => {
    let resolveFirstOcr: ((text: string) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveFirstOcr = resolve;
          })
      )
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);

    const isolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE))
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(extractTextMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);

    // Receipt #2 arrives while Receipt #1 is still reading OCR.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(isolateMock).toHaveBeenCalledTimes(1);
    expect(isolateMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /antre/i
    );

    // Clear active share intent and let Receipt #1 finish OCR + submit.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };

    await act(async () => {
      resolveFirstOcr?.(FAKE_RECEIPT_TEXT);
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    // Receipt #1 outcome must be preserved (not clobbered by Receipt #2 yet).
    expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
      'WARUNG BU SARI'
    );
    expect(screen.getByTestId('saved-amount')).toHaveTextContent('Rp25.000');
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /antre/i
    );
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Dismissing Receipt #1 processes queued Receipt #2 from its isolated cache path.
    await fireEvent.press(screen.getByTestId('receipt-done-button'));

    await waitFor(() => {
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(screen.getByTestId('saved-amount')).toHaveTextContent('Rp18.000');
    expect(screen.queryByTestId('receipt-queued-share-notice')).toBeNull();
    expect(extractTextMock).toHaveBeenCalledTimes(2);
    expect(extractTextMock).toHaveBeenLastCalledWith(ISOLATED_IMAGE_URI_2);
    expect(cleanupMock).toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);
  });

  it('keeps Receipt #1 and queued Receipt #2 intact during submitting when Receipt #3 arrives, cleans up Receipt #3 immediately, and notifies the user', async () => {
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    let firstSignal: AbortSignal | null | undefined;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);

    const isolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce((_url, init) => {
        firstSignal = init?.signal;
        return new Promise<Response>((resolve) => {
          resolveFirstFetch = resolve;
        });
      })
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // Receipt #2 arrives while Receipt #1 is submitting -> queued and isolated.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    expect(firstSignal?.aborted).toBe(false);
    expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /antre/i
    );

    // Receipt #3 arrives while Receipt #1 is still submitting and Receipt #2 is queued.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_3),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_3);
    });
    expect(cleanupMock).not.toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);
    expect(firstSignal?.aborted).toBe(false);
    expect(isolateMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /sudah antre/i
    );

    // Receipt #1 finishes cleanly.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveFirstFetch?.(createJsonResponse(201, SAVED_EXPENSE));
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
      'WARUNG BU SARI'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Closing Receipt #1 processes queued Receipt #2 (never Receipt #3).
    await fireEvent.press(screen.getByTestId('receipt-done-button'));

    await waitFor(() => {
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(extractTextMock).toHaveBeenCalledTimes(2);
    expect(extractTextMock).toHaveBeenLastCalledWith(ISOLATED_IMAGE_URI_2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('processes a queued Receipt #2 when cancelling Receipt #1 duplicate confirmation', async () => {
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const isolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={jest
          .fn<string, []>()
          .mockReturnValueOnce(FAKE_REQUEST_ID_1)
          .mockReturnValueOnce(FAKE_REQUEST_ID_2)}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={jest.fn().mockResolvedValue(true)}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };

    await act(async () => {
      resolveFirstFetch?.(
        createJsonResponse(409, {
          error: {
            code: 'possible_duplicate',
            message: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          expense: SAVED_EXPENSE,
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-duplicate')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /antre/i
    );

    await fireEvent.press(screen.getByTestId('duplicate-cancel-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(extractTextMock).toHaveBeenLastCalledWith(ISOLATED_IMAGE_URI_2);
  });

  it('cleans up a queued receipt cache file on account switch, logout, and unmount without leaking or crossing accounts', async () => {
    // Part A: Account switch cleans up both in-flight and queued isolated images.
    const switchCleanupMock = jest.fn().mockResolvedValue(true);
    const switchExtractMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementation(() => new Promise<string>(() => {}));
    const switchIsolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);

    const switchApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={switchExtractMock}
        isolateCachedImage={switchIsolateMock}
        cleanupCachedImage={switchCleanupMock}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await switchApp.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={switchExtractMock}
        isolateCachedImage={switchIsolateMock}
        cleanupCachedImage={switchCleanupMock}
      />
    );
    expect(screen.getByTestId('receipt-queued-share-notice')).toBeTruthy();

    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await switchApp.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_B}
        extractText={switchExtractMock}
        isolateCachedImage={switchIsolateMock}
        cleanupCachedImage={switchCleanupMock}
      />
    );

    await waitFor(() => {
      expect(switchCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
      expect(switchCleanupMock).toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);
    });
    expect(switchExtractMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('receipt-queued-share-notice')).toBeNull();
    await switchApp.unmount();

    // Part B: Logout cleans up the queued isolated image.
    const logoutCleanupMock = jest.fn().mockResolvedValue(true);
    const logoutExtractMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementation(() => new Promise<string>(() => {}));
    const logoutIsolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const logoutApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        clearStoredSession={jest.fn().mockResolvedValue(true)}
        logoutApi={jest.fn().mockResolvedValue({ kind: 'ok' })}
        signOutGoogleAccount={jest.fn().mockResolvedValue(undefined)}
        extractText={logoutExtractMock}
        isolateCachedImage={logoutIsolateMock}
        cleanupCachedImage={logoutCleanupMock}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await logoutApp.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        clearStoredSession={jest.fn().mockResolvedValue(true)}
        logoutApi={jest.fn().mockResolvedValue({ kind: 'ok' })}
        signOutGoogleAccount={jest.fn().mockResolvedValue(undefined)}
        extractText={logoutExtractMock}
        isolateCachedImage={logoutIsolateMock}
        cleanupCachedImage={logoutCleanupMock}
      />
    );

    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await fireEvent.press(screen.getByTestId('logout-button'));
    await fireEvent.press(screen.getByTestId('logout-confirm-button'));

    await waitFor(() => {
      expect(logoutCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
      expect(logoutCleanupMock).toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);
    });
    expect(logoutExtractMock).toHaveBeenCalledTimes(1);
    await logoutApp.unmount();

    // Part C: Unmount cleans up the queued isolated image.
    const unmountCleanupMock = jest.fn().mockResolvedValue(true);
    const unmountExtractMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementation(() => new Promise<string>(() => {}));
    const unmountIsolateMock = jest
      .fn()
      .mockResolvedValue(ISOLATED_IMAGE_URI_2);

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const unmountApp = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={unmountExtractMock}
        isolateCachedImage={unmountIsolateMock}
        cleanupCachedImage={unmountCleanupMock}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await unmountApp.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={unmountExtractMock}
        isolateCachedImage={unmountIsolateMock}
        cleanupCachedImage={unmountCleanupMock}
      />
    );

    await unmountApp.unmount();

    await waitFor(() => {
      expect(unmountCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
      expect(unmountCleanupMock).toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);
    });
  });

  it('guards useReceiptShareFlow directly against replacing an in-flight receipt during reading_ocr or submitting while allowing retry and subsequent fresh receipts', async () => {
    // Part A: Guard during reading_ocr.
    let resolveFirstOcr: ((text: string) => void) | null = null;
    const ocrExtractMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveFirstOcr = resolve;
          })
      );
    const ocrCleanupMock = jest.fn().mockResolvedValue(true);
    const ocrFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE));

    const ocrHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: ocrExtractMock,
        cleanupCachedImage: ocrCleanupMock,
        submitReceipt: (options) =>
          submitReceiptText({ ...options, fetchImpl: ocrFetchMock }),
        createRequestId: () => FAKE_REQUEST_ID_1,
        getTodayLocalDate: () => '2026-12-28',
      })
    );

    let firstFlowPromise: Promise<void> | undefined;
    await act(async () => {
      firstFlowPromise =
        ocrHook.result.current.processSharedImage(FAKE_IMAGE_URI);
      await Promise.resolve();
    });
    expect(ocrHook.result.current.state.status).toBe('reading_ocr');

    // Calling processSharedImage with another URI or reportUnsupportedShare must NOT abort #1.
    await act(async () => {
      await ocrHook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
      ocrHook.result.current.reportUnsupportedShare('unsupported');
    });

    expect(ocrHook.result.current.state.status).toBe('reading_ocr');
    expect(ocrExtractMock).toHaveBeenCalledTimes(1);
    expect(ocrCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    expect(ocrCleanupMock).not.toHaveBeenCalledWith(FAKE_IMAGE_URI);

    await act(async () => {
      resolveFirstOcr?.(FAKE_RECEIPT_TEXT);
      await firstFlowPromise;
    });

    expect(ocrHook.result.current.state.status).toBe('saved');
    if (ocrHook.result.current.state.status === 'saved') {
      expect(ocrHook.result.current.state.expense.merchant).toBe(
        'WARUNG BU SARI'
      );
    }
    await ocrHook.unmount();

    // Part B: Guard during retry submitting, then allow a fresh receipt after settling.
    let resolveRetryFetch: ((res: Response) => void) | null = null;
    let retrySignal: AbortSignal | null | undefined;
    const submitExtractMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const submitCleanupMock = jest.fn().mockResolvedValue(true);
    const submitFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockImplementationOnce((_url, init) => {
        retrySignal = init?.signal;
        return new Promise<Response>((resolve) => {
          resolveRetryFetch = resolve;
        });
      })
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const submitHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: submitExtractMock,
        cleanupCachedImage: submitCleanupMock,
        submitReceipt: (options) =>
          submitReceiptText({ ...options, fetchImpl: submitFetchMock }),
        createRequestId: jest
          .fn<string, []>()
          .mockReturnValueOnce(FAKE_REQUEST_ID_1)
          .mockReturnValueOnce(FAKE_REQUEST_ID_2),
        getTodayLocalDate: () => '2026-12-28',
      })
    );

    await act(async () => {
      await submitHook.result.current.processSharedImage(FAKE_IMAGE_URI);
    });
    expect(submitHook.result.current.state.status).toBe('error');

    const errorFlowId =
      submitHook.result.current.state.status === 'error'
        ? submitHook.result.current.state.flowId
        : -1;

    let retryPromise: Promise<void> | undefined;
    await act(async () => {
      retryPromise = submitHook.result.current.retry(errorFlowId);
      await Promise.resolve();
    });
    expect(submitHook.result.current.state.status).toBe('submitting');

    // Second receipt during active retry must NOT abort retry.
    await act(async () => {
      await submitHook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
    });
    expect(retrySignal?.aborted).toBe(false);
    expect(submitHook.result.current.state.status).toBe('submitting');
    expect(submitCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);

    await act(async () => {
      resolveRetryFetch?.(createJsonResponse(201, SAVED_EXPENSE));
      await retryPromise;
    });
    expect(submitHook.result.current.state.status).toBe('saved');

    // Once settled (no longer in-flight), starting a fresh receipt succeeds cleanly.
    await act(async () => {
      await submitHook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
    });
    expect(submitHook.result.current.state.status).toBe('saved');
    if (submitHook.result.current.state.status === 'saved') {
      expect(submitHook.result.current.state.expense.merchant).toBe(
        'KOPI KAMPUS'
      );
    }
    await submitHook.unmount();
  });

  it('does not rehydrate pending expense storage when the receipt share notice changes', async () => {
    let resolveSubmit: ((res: Response) => void) | null = null;
    const pendingStorage: PendingManualExpenseStorage = {
      load: jest.fn(async () => ({ ok: true as const, payload: null })),
      save: jest.fn(async () => {}),
      clear: jest.fn(async () => true),
    };
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const isolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSubmit = resolve;
          })
      );

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        pendingExpenseStorage={pendingStorage}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(pendingStorage.load).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        pendingExpenseStorage={pendingStorage}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-queued-share-notice')).toBeTruthy();
    });
    expect(pendingStorage.load).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSubmit?.(createJsonResponse(201, SAVED_EXPENSE));
    });
  });

  it('preserves an in-flight receipt and queued receipt when a non-image share or share error arrives', async () => {
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const isolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={jest
          .fn<string, []>()
          .mockReturnValueOnce(FAKE_REQUEST_ID_1)
          .mockReturnValueOnce(FAKE_REQUEST_ID_2)}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    // Queue Receipt #2 while Receipt #1 is submitting.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Non-image PDF share arrives while #1 is submitting and #2 is queued.
    const cachedPdfUri = 'file:///data/user/0/com.strugo.app/cache/notes.pdf';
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
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(cleanupMock).toHaveBeenCalledWith(cachedPdfUri);
    });
    expect(cleanupMock).not.toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);
    expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /Hanya gambar struk/i
    );

    // Share intent error arrives while #1 is still submitting and #2 is queued.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: 'share_decode_failed',
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /tetap antre/i
    );

    // Finish #1 -> dismiss #1 -> #2 still runs cleanly!
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveFirstFetch?.(createJsonResponse(201, SAVED_EXPENSE));
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('receipt-done-button'));

    await waitFor(() => {
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(extractTextMock).toHaveBeenLastCalledWith(ISOLATED_IMAGE_URI_2);
  });

  it('preserves a queued Receipt #2 while isolating when the manual form opens and Receipt #3 arrives, rejecting Receipt #3 instead of dropping Receipt #2', async () => {
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    let resolveSecondIsolation: ((uri: string) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const isolateMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveSecondIsolation = resolve;
          })
      )
      .mockResolvedValueOnce(ISOLATED_IMAGE_URI_3);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={jest
          .fn<string, []>()
          .mockReturnValueOnce(FAKE_REQUEST_ID_1)
          .mockReturnValueOnce(FAKE_REQUEST_ID_2)}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    // Receipt #2 arrives while Receipt #1 is submitting; its isolation stays pending.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Receipt #1 finishes and user dismisses it while Receipt #2's isolation is still pending.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveFirstFetch?.(createJsonResponse(201, SAVED_EXPENSE));
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('receipt-done-button'));

    await waitFor(() => {
      expect(screen.getByTestId('home-manual-expense-fab')).toBeTruthy();
    });

    // User opens the manual expense form and Receipt #3 arrives while Receipt #2 is still isolating.
    await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
    await screen.findByTestId('manual-expense-screen');

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_3),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Queue is STILL occupied by Receipt #2 -> Receipt #3 must NOT be isolated or replace #2.
    expect(isolateMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('manual-deferred-share-notice')).toHaveTextContent(
      /sudah antre/i
    );

    // Now Receipt #2 finishes isolating while manual form is open -> #3 is cleaned up, #2 is preserved!
    await act(async () => {
      resolveSecondIsolation?.(ISOLATED_IMAGE_URI_2);
    });

    await waitFor(() => {
      expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_3);
    });
    expect(cleanupMock).not.toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);

    // Closing the manual form processes Receipt #2 in FIFO order (never replaced by Receipt #3).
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
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(screen.queryByTestId('receipt-queued-share-notice')).toBeNull();
    expect(extractTextMock).toHaveBeenCalledTimes(2);
    expect(extractTextMock).toHaveBeenLastCalledWith(ISOLATED_IMAGE_URI_2);
  });

  it('preserves Receipt #1 manual_fallback and keeps Receipt #2 queued when closing or saving a prior pending manual expense', async () => {
    let storedPending: CreateManualExpensePayload | null = {
      request_id: 'aaaa1111-2222-4333-8444-555566667777',
      amount: 12000,
      merchant: 'Fotokopi Lama',
      spent_on: '2026-12-27',
    };
    const pendingStorage: PendingManualExpenseStorage = {
      load: jest.fn(async () => ({ ok: true as const, payload: storedPending })),
      save: jest.fn(async (_accountKey, payload) => {
        storedPending = payload;
      }),
      clear: jest.fn(async () => {
        storedPending = null;
        return true;
      }),
    };

    const manualSavedExpense: ManualExpenseRecord = {
      id: '9f8e7d6c-5b4a-4321-8765-123456789abc',
      amount: 12000,
      merchant: 'Fotokopi Lama',
      spent_on: '2026-12-27',
      source: 'manual',
      created_at: '2026-12-28T06:00:00Z',
    };
    const manualFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, manualSavedExpense));

    let resolveFirstOcr: ((text: string) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveFirstOcr = resolve;
          })
      )
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const isolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const receiptFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        pendingExpenseStorage={pendingStorage}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: manualFetchMock })
        }
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_2}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });

    // Receipt B arrives while Receipt A is still reading OCR.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        pendingExpenseStorage={pendingStorage}
        createManualExpenseApi={(options) =>
          createManualExpense({ ...options, fetchImpl: manualFetchMock })
        }
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: receiptFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_2}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Receipt A ends in manual_fallback (unreadable OCR).
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveFirstOcr?.('   ');
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    // Tapping "Isi manual" resumes the older pending manual expense (openedFromReceiptFallback === false).
    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });

    // Closing the older pending manual expense MUST keep Receipt A's manual_fallback open and NOT start Receipt B!
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /antre/i
    );

    // Reopening and SAVING the older pending manual expense MUST STILL keep Receipt A's manual_fallback open and NOT start Receipt B!
    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-uncertain-banner')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('manual-expense-submit-button'));
    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });
    expect(manualFetchMock).toHaveBeenCalledTimes(1);
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /antre/i
    );

    // Now tapping "Isi manual" opens the clean fallback form for Receipt A (openedFromReceiptFallback === true).
    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-fallback-banner')).toBeTruthy();
    });

    // Closing Receipt A's fallback form finally resolves Receipt A and flushes queued Receipt B!
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));
    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(extractTextMock).toHaveBeenCalledTimes(2);
    expect(extractTextMock).toHaveBeenLastCalledWith(ISOLATED_IMAGE_URI_2);
  });

  it('keeps strict FIFO order and never drops Receipt #2 when Receipt #3 and #4 arrive during the async flush gap on HomeScreen', async () => {
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    let resolveSecondIsolation: ((uri: string) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const isolateMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveSecondIsolation = resolve;
          })
      )
      .mockResolvedValueOnce(ISOLATED_IMAGE_URI_3);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={jest
          .fn<string, []>()
          .mockReturnValueOnce(FAKE_REQUEST_ID_1)
          .mockReturnValueOnce(FAKE_REQUEST_ID_2)}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    // Receipt B arrives while Receipt A is submitting; isolation remains pending.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Receipt A finishes and is dismissed while Receipt B is STILL isolating (async flush gap).
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveFirstFetch?.(createJsonResponse(201, SAVED_EXPENSE));
    });
    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('receipt-done-button'));

    // Receipt C arrives during the async flush gap -> MUST NOT jump ahead of B!
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_3),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Receipt D also arrives during the async flush gap -> MUST NOT displace or drop B!
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_4),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Neither C nor D started OCR or isolation.
    expect(extractTextMock).toHaveBeenCalledTimes(1);
    expect(isolateMock).toHaveBeenCalledTimes(1);

    // Open and immediately close manual form while B is still isolating -> double-flush guard must not run B twice!
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
    await screen.findByTestId('manual-expense-screen');
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));

    // Now Receipt B's isolation resolves -> Receipt B runs ONCE (strict FIFO A -> B), C & D are cleaned up!
    await act(async () => {
      resolveSecondIsolation?.(ISOLATED_IMAGE_URI_2);
    });

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(extractTextMock).toHaveBeenCalledTimes(2);
    expect(extractTextMock).toHaveBeenNthCalledWith(1, FAKE_IMAGE_URI);
    expect(extractTextMock).toHaveBeenNthCalledWith(2, ISOLATED_IMAGE_URI_2);
    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_3);
    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_4);
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /sudah antre/i
    );
  });

  it('preserves the bagikan ulang notice for Receipt C through manual form and queued Receipt B processing', async () => {
    let resolveSubmit: ((res: Response) => void) | null = null;
    let resolveIsolation: ((uri: string) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const isolateMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveIsolation = resolve;
          })
      );
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSubmit = resolve;
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveSubmit?.(createJsonResponse(201, SAVED_EXPENSE));
    });
    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('receipt-done-button'));

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_3),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/bagikan ulang/i)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('home-manual-expense-fab'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();
      expect(screen.getByTestId('manual-deferred-share-notice')).toHaveTextContent(
        /bagikan ulang/i
      );
    });
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));

    await act(async () => {
      resolveIsolation?.(ISOLATED_IMAGE_URI_2);
    });
    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    expect(screen.getByText(/bagikan ulang/i)).toBeTruthy();
  });

  it('replaces the stale queued notice on Receipt A after B fails while an older pending manual expense is open', async () => {
    const pending: CreateManualExpensePayload = {
      request_id: 'bbbb1111-2222-4333-8444-555566667777',
      amount: 12000,
      merchant: 'Warung Lama',
      spent_on: '2026-12-27',
    };
    const pendingStorage: PendingManualExpenseStorage = {
      load: jest.fn(async () => ({ ok: true as const, payload: pending })),
      save: jest.fn(async () => {}),
      clear: jest.fn(async () => true),
    };
    let resolveOcr: ((text: string) => void) | null = null;
    let rejectIsolation: ((reason?: unknown) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveOcr = resolve;
          })
      );
    const isolateMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((_resolve, reject) => {
            rejectIsolation = reject;
          })
      );
    const cleanupMock = jest.fn().mockResolvedValue(true);

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        pendingExpenseStorage={pendingStorage}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );
    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        pendingExpenseStorage={pendingStorage}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await act(async () => {
      resolveOcr?.('   ');
    });
    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('manual-fallback-open-button'));
    await waitFor(() => {
      expect(screen.getByTestId('manual-expense-screen')).toBeTruthy();
    });

    await act(async () => {
      rejectIsolation?.(new Error('ENOSPC'));
    });
    await waitFor(() => {
      expect(
        screen.getByTestId('manual-deferred-share-notice')
      ).toHaveTextContent(/Gagal menyiapkan antrean/i);
    });
    await fireEvent.press(screen.getByTestId('manual-expense-back-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
      expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
        /Gagal menyiapkan antrean/i
      );
    });
    expect(screen.getByTestId('receipt-queued-share-notice')).not.toHaveTextContent(
      /masuk antrean|akan diproses/
    );
  });

  it('shows the isolation-failure share-again notice on Home when no receipt remains active', async () => {
    let resolveSubmit: ((res: Response) => void) | null = null;
    let resolveIsolation: ((uri: string) => void) | null = null;
    const extractTextMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValue(FAKE_RECEIPT_TEXT);
    const isolateMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveIsolation = resolve;
          })
      );
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>(
      () =>
        new Promise<Response>((resolve) => {
          resolveSubmit = resolve;
        })
    );

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );
    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await act(async () => {
      resolveSubmit?.(createJsonResponse(201, SAVED_EXPENSE));
    });
    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('receipt-done-button'));

    await act(async () => {
      resolveIsolation?.(FAKE_IMAGE_URI_2);
    });
    await waitFor(() => {
      expect(screen.getByText(/Gagal menyiapkan antrean/i)).toBeTruthy();
    });
  });

  it('does not move or delete an active OCR file when a second receipt reuses the same URI, and never falls back to an unisolated path on isolation failure', async () => {
    // Part A: Same URI as active OCR file -> do NOT isolate/move/delete, show re-share notice, finish A cleanly.
    const sameFilenameUri =
      'file:///data/user/0/com.strugo.app/cache/IMG_001.jpg';
    const sameFilenameRawPath = '/data/user/0/com.strugo.app/cache/IMG_001.jpg';
    let resolvePartAOcr: ((text: string) => void) | null = null;
    const partAExtractMock = jest
      .fn<Promise<string>, [string]>()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolvePartAOcr = resolve;
          })
      );
    const partAIsolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const partACleanupMock = jest.fn().mockResolvedValue(true);
    const partAFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE));

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(sameFilenameUri),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const partA = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={partAExtractMock}
        isolateCachedImage={partAIsolateMock}
        cleanupCachedImage={partACleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: partAFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-reading-ocr')).toBeTruthy();
    });

    // Second receipt arrives with normalized equivalent path matching active OCR URI.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(sameFilenameRawPath),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await partA.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={partAExtractMock}
        isolateCachedImage={partAIsolateMock}
        cleanupCachedImage={partACleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: partAFetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    expect(partAIsolateMock).not.toHaveBeenCalled();
    expect(partACleanupMock).not.toHaveBeenCalledWith(sameFilenameUri);
    expect(partACleanupMock).not.toHaveBeenCalledWith(sameFilenameRawPath);
    expect(screen.getByTestId('receipt-queued-share-notice')).toHaveTextContent(
      /Bagikan ulang/i
    );

    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolvePartAOcr?.(FAKE_RECEIPT_TEXT);
    });
    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('receipt-done-button'));
    await waitFor(() => {
      expect(screen.getByTestId('home-manual-expense-fab')).toBeTruthy();
    });
    expect(partAExtractMock).toHaveBeenCalledTimes(1);
    await partA.unmount();

    // Part B: Isolation rejects OR returns the same unisolated URI -> never fall back to unisolated URI!
    let resolvePartBFetch: ((res: Response) => void) | null = null;
    const partBExtractMock = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT)
      .mockResolvedValueOnce(FAKE_RECEIPT_TEXT_2);
    const partBIsolateMock = jest
      .fn<Promise<string>, [string]>()
      .mockRejectedValueOnce(new Error('ENOSPC'))
      .mockResolvedValueOnce(FAKE_IMAGE_URI_3) // same unisolated URI!
      .mockResolvedValueOnce(ISOLATED_IMAGE_URI_2);
    const partBCleanupMock = jest.fn().mockResolvedValue(true);
    const partBFetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolvePartBFetch = resolve;
          })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_EXPENSE_2));

    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI),
      resetShareIntent: jest.fn(),
      error: null,
    };

    const partB = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={partBExtractMock}
        isolateCachedImage={partBIsolateMock}
        cleanupCachedImage={partBCleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: partBFetchMock })
        }
        createRequestId={jest
          .fn<string, []>()
          .mockReturnValueOnce(FAKE_REQUEST_ID_1)
          .mockReturnValueOnce(FAKE_REQUEST_ID_2)}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    // B1: isolateCachedImage rejects -> clear failed entry, clean up unisolated URI, show notice.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await partB.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={partBExtractMock}
        isolateCachedImage={partBIsolateMock}
        cleanupCachedImage={partBCleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: partBFetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(partBCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
      expect(
        screen.getByTestId('receipt-queued-share-notice')
      ).toHaveTextContent(/Gagal menyiapkan antrean/i);
    });

    // B2: isolateCachedImage resolves to the SAME unisolated URI -> also rejected & cleaned up!
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_3),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await partB.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={partBExtractMock}
        isolateCachedImage={partBIsolateMock}
        cleanupCachedImage={partBCleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: partBFetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(partBCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_3);
      expect(
        screen.getByTestId('receipt-queued-share-notice')
      ).toHaveTextContent(/Gagal menyiapkan antrean/i);
    });

    // B3: Because failed entries cleared the slot, a subsequent share that isolates cleanly succeeds!
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_4),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await partB.rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={partBExtractMock}
        isolateCachedImage={partBIsolateMock}
        cleanupCachedImage={partBCleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: partBFetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolvePartBFetch?.(createJsonResponse(201, SAVED_EXPENSE));
    });
    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('receipt-done-button'));
    await waitFor(() => {
      expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
        'KOPI KAMPUS'
      );
    });
    expect(partBExtractMock).toHaveBeenCalledTimes(2);
    expect(partBExtractMock).toHaveBeenLastCalledWith(ISOLATED_IMAGE_URI_2);
    expect(partBExtractMock).not.toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    expect(partBExtractMock).not.toHaveBeenCalledWith(FAKE_IMAGE_URI_3);
    await partB.unmount();
  });

  it('notifies the user on LoginScreen and cleans up the queued receipt when session expires with a receipt in the queue', async () => {
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    const extractTextMock = jest.fn().mockResolvedValueOnce(FAKE_RECEIPT_TEXT);
    const isolateMock = jest.fn().mockResolvedValue(ISOLATED_IMAGE_URI_2);
    const cleanupMock = jest.fn().mockResolvedValue(true);
    const clearStoredSession = jest.fn().mockResolvedValue(true);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          })
      );

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        clearStoredSession={clearStoredSession}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-submitting')).toBeTruthy();
    });

    // Queue Receipt B while Receipt A is submitting.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        clearStoredSession={clearStoredSession}
        extractText={extractTextMock}
        isolateCachedImage={isolateMock}
        cleanupCachedImage={cleanupMock}
        submitReceipt={(options) =>
          submitReceiptText({ ...options, fetchImpl: fetchMock })
        }
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    // Receipt A receives 401 session_expired while Receipt B is queued.
    mockShareState = {
      isReady: true,
      hasShareIntent: false,
      shareIntent: EMPTY_SHARE_INTENT,
      resetShareIntent: jest.fn(),
      error: null,
    };
    await act(async () => {
      resolveFirstFetch?.(
        createJsonResponse(401, {
          error: {
            code: 'invalid_session',
            message: 'Sesi berakhir. Silakan masuk lagi.',
          },
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
      expect(screen.getByTestId('login-session-expired-banner')).toBeTruthy();
    });

    expect(cleanupMock).toHaveBeenCalledWith(ISOLATED_IMAGE_URI_2);
    expect(screen.getByTestId('login-session-expired-banner')).toHaveTextContent(
      /struk yang antre.*bagikan ulang/i
    );
    expect(screen.queryByTestId('receipt-auth-required')).toBeNull();
    expect(extractTextMock).toHaveBeenCalledTimes(1);
  });
});
