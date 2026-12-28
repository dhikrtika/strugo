import {
  extractTextFromImage,
  MAX_RECEIPT_TEXT_LENGTH,
  normalizeReceiptText,
  OcrError,
} from './ocr';

const mockExtractTextFromImage = jest.fn<Promise<string[]>, [string]>();
let mockIsSupported = true;

jest.mock('expo-text-extractor', () => ({
  get isSupported() {
    return mockIsSupported;
  },
  extractTextFromImage: (uri: string) => mockExtractTextFromImage(uri),
}));

describe('ocr service', () => {
  beforeEach(() => {
    mockIsSupported = true;
    mockExtractTextFromImage.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('menormalkan blok teks, menghapus baris kosong, dan memotong teks di atas 10000 karakter', () => {
    expect(
      normalizeReceiptText([
        '  PEMBAYARAN QRIS BERHASIL  ',
        '   ',
        'WARUNG BU SARI',
        'Total Rp25.000',
      ])
    ).toBe('PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\nTotal Rp25.000');

    expect(normalizeReceiptText(['   ', '\n\t'])).toBe('');
    expect(normalizeReceiptText('   \n  ')).toBe('');

    const longText = 'A'.repeat(MAX_RECEIPT_TEXT_LENGTH + 250);
    expect(normalizeReceiptText(longText)).toHaveLength(
      MAX_RECEIPT_TEXT_LENGTH
    );
  });

  it('membaca teks struk di HP tanpa mencatat teks struk ke log', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    mockExtractTextFromImage.mockResolvedValue([
      'PEMBAYARAN QRIS BERHASIL',
      'WARUNG BU SARI',
      'Total Rp25.000',
    ]);

    const result = await extractTextFromImage(
      'file:///cache/struk-palsu-01.jpg'
    );

    expect(mockExtractTextFromImage).toHaveBeenCalledWith(
      'file:///cache/struk-palsu-01.jpg'
    );
    expect(result).toBe(
      'PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\nTotal Rp25.000'
    );
    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('mengembalikan string kosong saat hasil OCR hanya spasi', async () => {
    mockExtractTextFromImage.mockResolvedValue(['   ', '\n']);

    await expect(
      extractTextFromImage('file:///cache/struk-kosong.jpg')
    ).resolves.toBe('');
  });

  it('melempar OcrError EMPTY_IMAGE_URI saat URI gambar kosong', async () => {
    await expect(extractTextFromImage('   ')).rejects.toMatchObject({
      name: 'OcrError',
      code: 'EMPTY_IMAGE_URI',
    });
  });

  it('melempar OcrError UNSUPPORTED_RUNTIME saat perangkat tidak mendukung OCR', async () => {
    mockIsSupported = false;

    await expect(
      extractTextFromImage('file:///cache/struk-palsu.jpg')
    ).rejects.toMatchObject({
      name: 'OcrError',
      code: 'UNSUPPORTED_RUNTIME',
    });
  });

  it('melempar OcrError EXTRACTION_FAILED saat pembacaan gagal tanpa membocorkan detail mentah', async () => {
    mockExtractTextFromImage.mockRejectedValue(
      new Error('native failure containing WARUNG BU SARI')
    );

    let thrown: unknown;
    try {
      await extractTextFromImage('file:///cache/struk-rusak.jpg');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(OcrError);
    expect((thrown as OcrError).code).toBe('EXTRACTION_FAILED');
    expect((thrown as OcrError).message).not.toContain('WARUNG BU SARI');
  });
});
