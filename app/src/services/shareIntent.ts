import { type ShareIntent, type ShareIntentFile } from 'expo-share-intent';

export interface SharedReceiptImage {
  readonly uri: string;
  readonly mimeType: string | null;
  readonly fileName: string | null;
}

const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|webp|heic|heif|bmp|gif)$/i;

function isImageFile(file: ShareIntentFile, intentType: ShareIntent['type']): boolean {
  const normalizedMime = file.mimeType?.trim().toLowerCase() ?? '';
  if (normalizedMime) {
    return normalizedMime.startsWith('image/');
  }

  if (intentType === 'media') {
    return true;
  }

  return IMAGE_EXTENSION_PATTERN.test(file.fileName ?? file.path);
}

/**
 * Extracts the first shared image URI from an expo-share-intent payload.
 * Returns null when no valid image file is present.
 */
export function extractSharedImage(
  shareIntent: ShareIntent | null | undefined
): SharedReceiptImage | null {
  if (!shareIntent?.files || shareIntent.files.length === 0) {
    return null;
  }

  for (const file of shareIntent.files) {
    const uri = file.path?.trim();
    if (!uri) {
      continue;
    }

    if (isImageFile(file, shareIntent.type)) {
      return {
        uri,
        mimeType: file.mimeType ?? null,
        fileName: file.fileName ?? null,
      };
    }
  }

  return null;
}
