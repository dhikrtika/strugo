export const MAX_RECEIPT_TEXT_LENGTH = 10000;

export type OcrErrorCode =
  | 'EMPTY_IMAGE_URI'
  | 'UNSUPPORTED_RUNTIME'
  | 'EXTRACTION_FAILED';

export class OcrError extends Error {
  readonly code: OcrErrorCode;

  constructor(code: OcrErrorCode, message: string) {
    super(message);
    this.name = 'OcrError';
    this.code = code;
  }
}

export type ImageTextExtractor = (imageUri: string) => Promise<string>;

interface NativeTextExtractorModule {
  readonly isSupported?: boolean;
  readonly extractTextFromImage?: (uri: string) => Promise<string[]>;
}

/**
 * Normalizes OCR output into a single trimmed string without truncating it.
 * Preserves the full text so callers can reject oversized receipts cleanly
 * instead of cutting off amounts at the end.
 */
export function normalizeReceiptText(
  rawText: readonly string[] | string
): string {
  const rawLines =
    typeof rawText === 'string'
      ? rawText.replace(/\r\n?/g, '\n').split('\n')
      : rawText.flatMap((block) => block.replace(/\r\n?/g, '\n').split('\n'));

  return rawLines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
}

/**
 * Returns true when receipt text exceeds MAX_RECEIPT_TEXT_LENGTH Unicode code
 * points, matching the server's Python string length limit.
 */
export function isReceiptTextTooLong(text: string): boolean {
  if (text.length <= MAX_RECEIPT_TEXT_LENGTH) {
    return false;
  }

  return Array.from(text).length > MAX_RECEIPT_TEXT_LENGTH;
}

function loadNativeTextExtractor(): NativeTextExtractorModule {
  try {
    // Lazy require avoids crashing Expo Go or Jest at import time when the native OCR module is absent.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-text-extractor') as NativeTextExtractorModule;
  } catch {
    throw new OcrError(
      'UNSUPPORTED_RUNTIME',
      'Pembacaan teks di HP hanya tersedia pada Development Build Android/iOS, bukan Expo Go.'
    );
  }
}

/**
 * Extracts text from a local receipt image strictly on-device.
 * The image URI never leaves the device, and extracted text is never logged.
 */
export async function extractTextFromImage(imageUri: string): Promise<string> {
  const trimmedUri = imageUri.trim();
  if (!trimmedUri) {
    throw new OcrError(
      'EMPTY_IMAGE_URI',
      'Gambar struk tidak ditemukan. Coba bagikan ulang gambarnya.'
    );
  }

  const extractorModule = loadNativeTextExtractor();
  if (
    !extractorModule.isSupported ||
    typeof extractorModule.extractTextFromImage !== 'function'
  ) {
    throw new OcrError(
      'UNSUPPORTED_RUNTIME',
      'Perangkat atau mode aplikasi ini belum mendukung pembacaan teks di HP.'
    );
  }

  try {
    const blocks = await extractorModule.extractTextFromImage(trimmedUri);
    return normalizeReceiptText(Array.isArray(blocks) ? blocks : []);
  } catch (error) {
    if (error instanceof OcrError) {
      throw error;
    }
    throw new OcrError(
      'EXTRACTION_FAILED',
      'Gagal membaca teks dari gambar struk di HP. Kamu bisa mengisi pengeluaran secara manual.'
    );
  }
}
