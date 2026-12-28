import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { type ShareIntent } from 'expo-share-intent';

import { StrugoApp } from '../../App';
import {
  submitStrukText,
  type FetchLike,
  type Pengeluaran,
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

const FAKE_IMAGE_URI =
  'file:///data/user/0/com.strugo.app/cache/struk-palsu-qris.jpg';
const FAKE_RECEIPT_TEXT =
  'PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000';
const FAKE_TOKEN = 'contoh-token-sesi-acak';
const FAKE_REQUEST_ID_1 = '7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10';
const FAKE_REQUEST_ID_2 = 'b1c2d3e4-5f6a-4b7c-8d9e-0f1a2b3c4d5e';

const SAVED_PENGELUARAN: Pengeluaran = {
  id: '3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51',
  nominal: 25000,
  merchant: 'WARUNG BU SARI',
  tanggal: '2026-12-28',
  sumber: 'struk',
  dibuat_pada: '2026-12-28T05:15:30Z',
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
        fileName: 'struk-palsu-qris.jpg',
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
    jest.restoreAllMocks();
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    }
  });

  it('membaca teks di HP, mengirim hanya teks ke /v1/struk, tidak pernah mengirim URI gambar atau mencatat teks ke log, lalu menampilkan hasil 201', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(createJsonResponse(201, SAVED_PENGELUARAN));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    expect(extractTextMock).toHaveBeenCalledWith(FAKE_IMAGE_URI);
    expect(mockShareState.resetShareIntent).toHaveBeenCalledTimes(1);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    const serializedBody = String(init?.body ?? '');
    expect(url).toBe('http://10.0.2.2:8000/v1/struk');
    expect(serializedBody).not.toContain(FAKE_IMAGE_URI);
    expect(serializedBody).not.toContain('file://');
    expect(JSON.parse(serializedBody)).toEqual({
      id_permintaan: FAKE_REQUEST_ID_1,
      teks: FAKE_RECEIPT_TEXT,
      tanggal_hari_ini: '2026-12-28',
      simpan_walau_mirip: false,
    });

    expect(screen.getByText('Pengeluaran tersimpan')).toBeTruthy();
    expect(screen.getByTestId('saved-merchant')).toHaveTextContent(
      'WARUNG BU SARI'
    );
    expect(screen.getByTestId('saved-nominal')).toHaveTextContent('Rp25.000');
    expect(screen.getByTestId('saved-date')).toHaveTextContent('28 Des 2026');

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('membuka fallback manual tanpa memanggil server saat teks OCR kosong atau hanya spasi', async () => {
    const extractTextMock = jest.fn().mockResolvedValue('   \n\t  ');
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();
    const onOpenManualInput = jest.fn();

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
        onOpenManualInput={onOpenManualInput}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onOpenManualInput).toHaveBeenCalledWith('ocr_empty');
  });

  it('menangani 409 mungkin_dobel: Batal menutup alur tanpa mengirim permintaan ulang', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(409, {
          error: {
            kode: 'mungkin_dobel',
            pesan: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          pengeluaran: SAVED_PENGELUARAN,
        })
      );

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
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
    expect(screen.getByTestId('duplicate-nominal')).toHaveTextContent(
      'Rp25.000'
    );
    expect(screen.getByTestId('duplicate-date')).toHaveTextContent(
      '28 Des 2026'
    );

    // Clear active share intent before dismissing so idle HomeScreen stays idle.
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
  });

  it('menangani 409 mungkin_dobel: Tetap simpan mengirim ulang dengan simpan_walau_mirip true dan id_permintaan yang sama', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(
        createJsonResponse(409, {
          error: {
            kode: 'mungkin_dobel',
            pesan: 'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?',
          },
          pengeluaran: SAVED_PENGELUARAN,
        })
      )
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_PENGELUARAN));

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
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

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));

    expect(firstBody.simpan_walau_mirip).toBe(false);
    expect(secondBody).toEqual({
      ...firstBody,
      simpan_walau_mirip: true,
    });
    expect(secondBody.id_permintaan).toBe(FAKE_REQUEST_ID_1);
  });

  it('membuka fallback manual saat server membalas 422 nominal_tidak_terbaca', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const onOpenManualInput = jest.fn();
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

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
        onOpenManualInput={onOpenManualInput}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-manual-fallback')).toBeTruthy();
    });

    expect(screen.getByTestId('manual-fallback-message')).toHaveTextContent(
      'Nominal tidak terbaca. Isi sendiri, ya.'
    );
    expect(onOpenManualInput).toHaveBeenCalledWith('nominal_tidak_terbaca');
  });

  it('mempertahankan id_permintaan yang sama saat mencoba lagi setelah error jaringan lalu membuat UUID baru untuk struk berikutnya', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const createIdMock = jest
      .fn<string, []>()
      .mockReturnValueOnce(FAKE_REQUEST_ID_1)
      .mockReturnValueOnce(FAKE_REQUEST_ID_2);

    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_PENGELUARAN))
      .mockResolvedValueOnce(createJsonResponse(201, SAVED_PENGELUARAN));

    const { rerender } = await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });

    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      /koneksi internet|server tidak terjangkau/i
    );

    // Retry should keep the exact same id_permintaan.
    await fireEvent.press(screen.getByTestId('receipt-retry-button'));

    await waitFor(() => {
      expect(screen.getByTestId('receipt-saved')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstAttemptBody = JSON.parse(
      String(fetchMock.mock.calls[0][1]?.body)
    );
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retryBody.id_permintaan).toBe(FAKE_REQUEST_ID_1);
    expect(retryBody).toEqual(firstAttemptBody);
    expect(createIdMock).toHaveBeenCalledTimes(1);

    // Trigger a brand-new shared image -> must use a new UUID.
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: createImageShareIntent('file:///cache/struk-palsu-2.jpg'),
      resetShareIntent: jest.fn(),
      error: null,
    };

    await rerender(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={createIdMock}
        getTodayLocalDate={() => '2026-12-28'}
      />
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    const newShareBody = JSON.parse(String(fetchMock.mock.calls[2][1]?.body));
    expect(newShareBody.id_permintaan).toBe(FAKE_REQUEST_ID_2);
    expect(createIdMock).toHaveBeenCalledTimes(2);
  });

  it('memanggil handler sesi berakhir saat server membalas 401 sesi_tidak_berlaku', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const onSessionExpired = jest.fn();
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue(
        createJsonResponse(401, {
          error: {
            kode: 'sesi_tidak_berlaku',
            pesan: 'Sesi berakhir. Silakan masuk lagi.',
          },
        })
      );

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
        createRequestId={() => FAKE_REQUEST_ID_1}
        getTodayLocalDate={() => '2026-12-28'}
        onSessionExpired={onSessionExpired}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-auth-required')).toBeTruthy();
    });

    expect(screen.getByTestId('auth-required-message')).toHaveTextContent(
      'Sesi berakhir. Silakan masuk lagi.'
    );
    expect(onSessionExpired).toHaveBeenCalledWith(
      'Sesi berakhir. Silakan masuk lagi.'
    );
  });

  it('menampilkan pemberitahuan belum login tanpa menjalankan OCR atau fetch saat authToken belum tersedia', async () => {
    const extractTextMock = jest.fn().mockResolvedValue(FAKE_RECEIPT_TEXT);
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();

    await render(
      <StrugoApp
        authToken={null}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-auth-required')).toBeTruthy();
    });

    expect(extractTextMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('menampilkan pesan jelas saat berkas yang dibagikan bukan gambar', async () => {
    mockShareState = {
      isReady: true,
      hasShareIntent: true,
      shareIntent: {
        type: 'text',
        text: 'Teks biasa',
        webUrl: null,
        files: null,
      },
      resetShareIntent: jest.fn(),
      error: null,
    };

    const extractTextMock = jest.fn();
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();

    await render(
      <StrugoApp
        authToken={FAKE_TOKEN}
        extractText={extractTextMock}
        submitStruk={(options) =>
          submitStrukText({ ...options, fetchImpl: fetchMock })
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('receipt-error')).toBeTruthy();
    });

    expect(screen.getByTestId('receipt-error-message')).toHaveTextContent(
      /Hanya gambar struk/i
    );
    expect(extractTextMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
