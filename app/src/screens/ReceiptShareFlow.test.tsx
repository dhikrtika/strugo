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
import { MAX_SHARED_IMAGE_BYTES } from '../services/shareIntent';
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

interface MockSharedFileDescriptor {
  readonly exists: boolean;
  readonly size: number;
  readonly header?: Uint8Array;
  readonly readError?: Error;
}

const mockDefaultValidJpegFile: MockSharedFileDescriptor = {
  exists: true,
  size: 84000,
  header: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
};

let mockSharedFileByUri: Record<string, MockSharedFileDescriptor> = {};

jest.mock('expo-file-system', () => {
  class MockFile {
    readonly uri: string;
    readonly exists: boolean;
    readonly size: number;
    private readonly descriptor: MockSharedFileDescriptor;

    constructor(uri: string) {
      this.uri = uri;
      this.descriptor = mockSharedFileByUri[uri] ?? mockDefaultValidJpegFile;
      this.exists = this.descriptor.exists;
      this.size = this.descriptor.size;
    }

    open() {
      const descriptor = this.descriptor;
      return {
        offset: 0,
        readBytes: async (length: number) => {
          if (descriptor.readError) {
            throw descriptor.readError;
          }
          return (descriptor.header ?? new Uint8Array()).slice(0, length);
        },
        close: () => {},
      };
    }
  }

  return {
    File: MockFile,
    FileMode: { ReadOnly: 'r' },
  };
});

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
    mockSharedFileByUri = {};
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

  it('ignores stale out-of-order responses from an earlier receipt after a newer receipt starts', async () => {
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
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // Receipt 2 arrives before Receipt 1 settles.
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
    expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
      'KOPI KAMPUS'
    );
    expect(screen.getByTestId('saved-amount')).toHaveTextContent('Rp18.000');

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
    });

    // Receipt 2 saved state must remain untouched.
    expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
      'KOPI KAMPUS'
    );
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

  it('rejects oversized and spoofed shared files before OCR or server submission', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const submitReceiptMock = jest.fn();
    const cleanupMock = jest.fn().mockResolvedValue(true);

    const oversizedHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: extractTextMock,
        submitReceipt: submitReceiptMock,
        cleanupCachedImage: cleanupMock,
        validateImageFile: async () => ({
          valid: false,
          reason: 'oversized',
        }),
      })
    );

    await act(async () => {
      await oversizedHook.result.current.processSharedImage(FAKE_IMAGE_URI);
    });

    expect(oversizedHook.result.current.state.status).toBe('error');
    if (oversizedHook.result.current.state.status === 'error') {
      expect(oversizedHook.result.current.state.kind).toBe(
        'unsupported_share'
      );
      expect(oversizedHook.result.current.state.message).toBe(
        'Ukuran gambar terlalu besar. Pilih gambar struk di bawah 20 MB.'
      );
      expect(oversizedHook.result.current.state.canRetry).toBe(false);
    }
    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(extractTextMock).not.toHaveBeenCalled();
    expect(submitReceiptMock).not.toHaveBeenCalled();
    await oversizedHook.unmount();

    const spoofedExtractMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const spoofedSubmitMock = jest.fn();
    const spoofedCleanupMock = jest.fn().mockResolvedValue(true);
    const spoofedHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: spoofedExtractMock,
        submitReceipt: spoofedSubmitMock,
        cleanupCachedImage: spoofedCleanupMock,
        validateImageFile: async () => ({
          valid: false,
          reason: 'not_image',
        }),
      })
    );

    await act(async () => {
      await spoofedHook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
    });

    expect(spoofedHook.result.current.state.status).toBe('error');
    if (spoofedHook.result.current.state.status === 'error') {
      expect(spoofedHook.result.current.state.kind).toBe(
        'unsupported_share'
      );
      expect(spoofedHook.result.current.state.message).toBe(
        'File yang dibagikan bukan gambar struk yang valid.'
      );
      expect(spoofedHook.result.current.state.canRetry).toBe(false);
    }
    expect(spoofedCleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    expect(spoofedExtractMock).not.toHaveBeenCalled();
    expect(spoofedSubmitMock).not.toHaveBeenCalled();
  });

  it('ignores stale validateImageFile resolution after reset, logout, or unmount without calling extractText', async () => {
    // Part A: reset() while validateImageFile is pending.
    let resolveResetValidation:
      | ((result: { readonly valid: true } | { readonly valid: false; readonly reason: 'not_image' }) => void)
      | null = null;
    const extractAfterReset = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const cleanupAfterReset = jest.fn().mockResolvedValue(true);

    const resetHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: extractAfterReset,
        cleanupCachedImage: cleanupAfterReset,
        validateImageFile: () =>
          new Promise((resolve) => {
            resolveResetValidation = resolve;
          }),
      })
    );

    let resetFlowPromise: Promise<void> | undefined;
    await act(async () => {
      resetFlowPromise =
        resetHook.result.current.processSharedImage(FAKE_IMAGE_URI);
      await Promise.resolve();
    });

    expect(resetHook.result.current.state.status).toBe('reading_ocr');

    await act(async () => {
      resetHook.result.current.reset();
    });

    expect(resetHook.result.current.state.status).toBe('idle');
    expect(cleanupAfterReset).toHaveBeenCalledWith(FAKE_IMAGE_URI);

    await act(async () => {
      resolveResetValidation?.({ valid: false, reason: 'not_image' });
      await resetFlowPromise;
    });

    expect(resetHook.result.current.state.status).toBe('idle');
    expect(extractAfterReset).not.toHaveBeenCalled();
    await resetHook.unmount();

    // Part B: logout (authToken -> null) while validateImageFile is pending.
    let resolveLogoutValidation:
      | ((result: { readonly valid: true }) => void)
      | null = null;
    const extractAfterLogout = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const cleanupAfterLogout = jest.fn().mockResolvedValue(true);

    const logoutHook = await renderHook(
      ({ token }: { token: string | null }) =>
        useReceiptShareFlow({
          apiUrl: 'http://10.0.2.2:8000',
          authToken: token,
          extractText: extractAfterLogout,
          cleanupCachedImage: cleanupAfterLogout,
          validateImageFile: () =>
            new Promise((resolve) => {
              resolveLogoutValidation = resolve;
            }),
        }),
      { initialProps: { token: FAKE_TOKEN_A as string | null } }
    );

    let logoutFlowPromise: Promise<void> | undefined;
    await act(async () => {
      logoutFlowPromise =
        logoutHook.result.current.processSharedImage(FAKE_IMAGE_URI);
      await Promise.resolve();
    });

    expect(logoutHook.result.current.state.status).toBe('reading_ocr');

    await logoutHook.rerender({ token: null });
    expect(logoutHook.result.current.state.status).toBe('idle');
    expect(cleanupAfterLogout).toHaveBeenCalledWith(FAKE_IMAGE_URI);

    await act(async () => {
      resolveLogoutValidation?.({ valid: true });
      await logoutFlowPromise;
    });

    expect(logoutHook.result.current.state.status).toBe('idle');
    expect(extractAfterLogout).not.toHaveBeenCalled();
    await logoutHook.unmount();

    // Part C: unmount while validateImageFile is pending.
    let resolveUnmountValidation:
      | ((result: { readonly valid: true }) => void)
      | null = null;
    const extractAfterUnmount = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const cleanupAfterUnmount = jest.fn().mockResolvedValue(true);

    const unmountHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: FAKE_TOKEN_A,
        extractText: extractAfterUnmount,
        cleanupCachedImage: cleanupAfterUnmount,
        validateImageFile: () =>
          new Promise((resolve) => {
            resolveUnmountValidation = resolve;
          }),
      })
    );

    let unmountFlowPromise: Promise<void> | undefined;
    await act(async () => {
      unmountFlowPromise =
        unmountHook.result.current.processSharedImage(FAKE_IMAGE_URI);
      await Promise.resolve();
    });

    expect(unmountHook.result.current.state.status).toBe('reading_ocr');

    await unmountHook.unmount();
    expect(cleanupAfterUnmount).toHaveBeenCalledWith(FAKE_IMAGE_URI);

    await act(async () => {
      resolveUnmountValidation?.({ valid: true });
      await unmountFlowPromise;
    });

    expect(extractAfterUnmount).not.toHaveBeenCalled();
  });

  it('checks apiUrl and authToken synchronously before calling validateImageFile', async () => {
    const validateMock = jest.fn().mockResolvedValue({ valid: true });
    const cleanupMock = jest.fn().mockResolvedValue(true);

    const unauthHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: 'http://10.0.2.2:8000',
        authToken: null,
        cleanupCachedImage: cleanupMock,
        validateImageFile: validateMock,
      })
    );

    await act(async () => {
      await unauthHook.result.current.processSharedImage(FAKE_IMAGE_URI);
    });

    expect(unauthHook.result.current.state.status).toBe('auth_required');
    expect(validateMock).not.toHaveBeenCalled();
    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    await unauthHook.unmount();

    const noConfigHook = await renderHook(() =>
      useReceiptShareFlow({
        apiUrl: '',
        authToken: FAKE_TOKEN_A,
        cleanupCachedImage: cleanupMock,
        validateImageFile: validateMock,
      })
    );

    await act(async () => {
      await noConfigHook.result.current.processSharedImage(FAKE_IMAGE_URI_2);
    });

    expect(noConfigHook.result.current.state.status).toBe('error');
    if (noConfigHook.result.current.state.status === 'error') {
      expect(noConfigHook.result.current.state.kind).toBe('config');
    }
    expect(validateMock).not.toHaveBeenCalled();
    expect(cleanupMock).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    await noConfigHook.unmount();
  });

  it('rejects oversized, spoofed non-image, and unavailable shared files end-to-end through StrugoApp', async () => {
    // Case 1: Oversized file on disk (even when ShareIntent metadata size looks small).
    mockSharedFileByUri = {
      [FAKE_IMAGE_URI]: {
        exists: true,
        size: MAX_SHARED_IMAGE_BYTES + 1,
        header: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      },
    };
    const oversizedExtract = jest.fn();
    const oversizedSubmit = jest.fn();
    const oversizedCleanup = jest.fn().mockResolvedValue(true);

    const oversizedRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={oversizedExtract}
        submitReceipt={oversizedSubmit}
        cleanupCachedImage={oversizedCleanup}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      'Ukuran gambar terlalu besar. Pilih gambar struk di bawah 20 MB.'
    );
    expect(screen.queryByTestId('receipt-retry-button')).toBeNull();
    expect(oversizedCleanup).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(oversizedExtract).not.toHaveBeenCalled();
    expect(oversizedSubmit).not.toHaveBeenCalled();
    await oversizedRender.unmount();

    // Case 2: Spoofed non-image (PDF header disguised as .jpg).
    mockSharedFileByUri = {
      [FAKE_IMAGE_URI_2]: {
        exists: true,
        size: 4096,
        header: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]),
      },
    };
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(FAKE_IMAGE_URI_2),
      resetShareIntent: jest.fn(),
      error: null,
    };
    const spoofedExtract = jest.fn();
    const spoofedSubmit = jest.fn();
    const spoofedCleanup = jest.fn().mockResolvedValue(true);

    const spoofedRender = await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={spoofedExtract}
        submitReceipt={spoofedSubmit}
        cleanupCachedImage={spoofedCleanup}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      'File yang dibagikan bukan gambar struk yang valid.'
    );
    expect(spoofedCleanup).toHaveBeenCalledWith(FAKE_IMAGE_URI_2);
    expect(spoofedExtract).not.toHaveBeenCalled();
    expect(spoofedSubmit).not.toHaveBeenCalled();
    await spoofedRender.unmount();

    // Case 3: Unavailable / missing file (exists: false).
    const missingUri = 'file:///data/user/0/com.strugo.app/cache/missing.jpg';
    mockSharedFileByUri = {
      [missingUri]: {
        exists: false,
        size: 0,
      },
    };
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent(missingUri),
      resetShareIntent: jest.fn(),
      error: null,
    };
    const missingExtract = jest.fn();
    const missingSubmit = jest.fn();
    const missingCleanup = jest.fn().mockResolvedValue(true);

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN_A}
        extractText={missingExtract}
        submitReceipt={missingSubmit}
        cleanupCachedImage={missingCleanup}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      'File yang dibagikan bukan gambar struk yang valid.'
    );
    expect(missingCleanup).toHaveBeenCalledWith(missingUri);
    expect(missingExtract).not.toHaveBeenCalled();
    expect(missingSubmit).not.toHaveBeenCalled();
  });
});
