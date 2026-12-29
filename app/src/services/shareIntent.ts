import { type ShareIntent, type ShareIntentFile } from 'expo-share-intent';

export interface SharedReceiptImage {
  readonly uri: string;
  readonly mimeType: string | null;
  readonly fileName: string | null;
}

const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|webp|heic|heif|bmp|gif)$/i;

function isImageFile(
  file: ShareIntentFile,
  intentType: ShareIntent['type']
): boolean {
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

/**
 * Returns all non-empty file URIs present on a ShareIntent so cached files can be cleaned up
 * even for unsupported or secondary shared items.
 */
export function extractAllSharedFileUris(
  shareIntent: ShareIntent | null | undefined
): string[] {
  if (!shareIntent?.files || shareIntent.files.length === 0) {
    return [];
  }

  const uris: string[] = [];
  for (const file of shareIntent.files) {
    const uri = file.path?.trim();
    if (uri) {
      uris.push(uri);
    }
  }
  return uris;
}

/**
 * Builds a deterministic in-memory fingerprint for a delivered ShareIntent payload
 * to prevent duplicate processing of the same Share event without persisting or logging content.
 */
export function getShareIntentFingerprint(
  shareIntent: ShareIntent | null | undefined
): string {
  if (!shareIntent) {
    return '';
  }

  const filesKey = (shareIntent.files ?? [])
    .map((file) =>
      [
        file.path ?? '',
        file.mimeType ?? '',
        file.fileName ?? '',
        file.size ?? '',
        file.width ?? '',
        file.height ?? '',
      ].join('|')
    )
    .join(';');

  return [
    shareIntent.type ?? '',
    filesKey,
    shareIntent.webUrl ?? '',
    shareIntent.text ? `text:${shareIntent.text.length}` : '',
  ].join('::');
}
