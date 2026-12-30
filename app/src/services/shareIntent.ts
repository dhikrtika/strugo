import { type ShareIntent, type ShareIntentFile } from 'expo-share-intent';
import { Platform } from 'react-native';

import { encodeRawLocalPathToFileUri } from './receiptCache';

export interface SharedReceiptImage {
  readonly uri: string;
  readonly mimeType: string | null;
  readonly fileName: string | null;
}

const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|webp|heic|heif|bmp|gif)$/i;

function encodeRawPosixPathToFileUri(rawPosixPath: string): string {
  const encodedPath = rawPosixPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `file://${encodedPath}`;
}

/**
 * Normalizes a ShareIntentFile path into a single canonical percent-encoded file:// URI.
 * On Android, expo-share-intent prepends "file://" onto the raw Android filePath without
 * percent-encoding %, #, ?, or spaces; this converts raw paths once per segment while
 * preserving already percent-encoded URIs (such as iOS URL.absoluteString) without
 * double-encoding.
 */
export function normalizeSharedFileUri(file: ShareIntentFile): string | null {
  const rawPath = file.path?.trim() ?? '';
  if (rawPath.length === 0) {
    return null;
  }

  // Raw absolute filesystem path without a scheme (e.g. /data/... or iOS PHAsset path).
  if (rawPath.startsWith('/')) {
    return encodeRawPosixPathToFileUri(rawPath);
  }

  // Non-file URIs (e.g. content:// or https://) pass through untouched.
  if (!rawPath.startsWith('file://')) {
    return rawPath;
  }

  const pathPart = rawPath.slice('file://'.length);
  if (!pathPart.startsWith('/')) {
    return rawPath;
  }

  const rawFileName = file.fileName?.trim() ?? '';
  const lastSegment = pathPart.split('/').pop() ?? '';
  const encodedFileName =
    rawFileName.length > 0 ? encodeURIComponent(rawFileName) : '';

  const isAlreadyEncodedByFileName =
    rawFileName.length > 0 &&
    lastSegment !== rawFileName &&
    lastSegment === encodedFileName;
  const isRawPathByFileName =
    rawFileName.length > 0 &&
    lastSegment === rawFileName &&
    lastSegment !== encodedFileName;

  if (
    isRawPathByFileName ||
    (Platform.OS === 'android' && !isAlreadyEncodedByFileName)
  ) {
    return encodeRawPosixPathToFileUri(pathPart);
  }

  return encodeRawLocalPathToFileUri(rawPath);
}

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
    const uri = normalizeSharedFileUri(file);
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
 * Returns all non-empty canonical file URIs present on a ShareIntent so cached files can be
 * cleaned up consistently even for unsupported or secondary shared items.
 */
export function extractAllSharedFileUris(
  shareIntent: ShareIntent | null | undefined
): string[] {
  if (!shareIntent?.files || shareIntent.files.length === 0) {
    return [];
  }

  const uris: string[] = [];
  for (const file of shareIntent.files) {
    const uri = normalizeSharedFileUri(file);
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
