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

  it('normalizes OCR blocks, drops blank lines, and caps at 10000 Unicode code points', () => {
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
    expect(Array.from(normalizeReceiptText(longText))).toHaveLength(
      MAX_RECEIPT_TEXT_LENGTH
    );
  });

  it('truncates by Unicode code points without splitting surrogate-pair emojis at index 9999-10000', () => {
    const emoji = '🧾';
    expect(emoji.length).toBe(2);

    const textWithBoundaryEmoji = `${'A'.repeat(MAX_RECEIPT_TEXT_LENGTH - 1)}${emoji}TAIL`;
    const normalized = normalizeReceiptText(textWithBoundaryEmoji);
    const codePoints = Array.from(normalized);

    expect(codePoints).toHaveLength(MAX_RECEIPT_TEXT_LENGTH);
    expect(codePoints[MAX_RECEIPT_TEXT_LENGTH - 1]).toBe(emoji);
    // Verify no lone UTF-16 surrogates exist in the truncated output.
    expect(normalized).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    );
  });

  it('extracts text on-device without logging raw receipt text', async () => {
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
      'file:///cache/fake-receipt-01.jpg'
    );

    expect(mockExtractTextFromImage).toHaveBeenCalledWith(
      'file:///cache/fake-receipt-01.jpg'
    );
    expect(result).toBe(
      'PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\nTotal Rp25.000'
    );
    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('returns an empty string when native OCR outputs whitespace-only blocks', async () => {
    mockExtractTextFromImage.mockResolvedValue(['   ', '\n']);

    await expect(
      extractTextFromImage('file:///cache/empty-receipt.jpg')
    ).resolves.toBe('');
  });

  it('throws OcrError EMPTY_IMAGE_URI when image URI is blank', async () => {
    await expect(extractTextFromImage('   ')).rejects.toMatchObject({
      name: 'OcrError',
      code: 'EMPTY_IMAGE_URI',
    });
  });

  it('throws OcrError UNSUPPORTED_RUNTIME when device OCR is unsupported', async () => {
    mockIsSupported = false;

    await expect(
      extractTextFromImage('file:///cache/fake-receipt.jpg')
    ).rejects.toMatchObject({
      name: 'OcrError',
      code: 'UNSUPPORTED_RUNTIME',
    });
  });

  it('throws OcrError EXTRACTION_FAILED on native failure without leaking raw text', async () => {
    mockExtractTextFromImage.mockRejectedValue(
      new Error('native failure containing WARUNG BU SARI')
    );

    let thrown: unknown;
    try {
      await extractTextFromImage('file:///cache/corrupt-receipt.jpg');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(OcrError);
    expect((thrown as OcrError).code).toBe('EXTRACTION_FAILED');
    expect((thrown as OcrError).message).not.toContain('WARUNG BU SARI');
  });
});
