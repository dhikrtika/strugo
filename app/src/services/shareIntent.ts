import { type ShareIntent, type ShareIntentFile } from 'expo-share-intent';
import { Platform } from 'react-native';

import { encodeRawLocalPathToFileUri } from './receiptCache';

export interface SharedReceiptImage {
  readonly uri: string;
  readonly mimeType: string | null;
  readonly fileName: string | null;
}

/** Maximum shared receipt image size accepted by Strugo. */
export const MAX_SHARED_IMAGE_BYTES = 20 * 1024 * 1024;

export interface SharedImageFileAdapter {
  readonly getSize: (fileUri: string) => number | Promise<number>;
  readonly readHeader: (
    fileUri: string,
    length: number
  ) => Uint8Array | Promise<Uint8Array>;
}

export type SharedImageValidationResult =
  | { readonly valid: true }
  | {
      readonly valid: false;
      readonly reason: 'oversized' | 'empty' | 'not_image' | 'unavailable';
    };

const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|webp|heic|heif|bmp|gif)$/i;
const SHARED_IMAGE_HEADER_BYTES = 32;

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

function isValidMetadataSize(size: unknown): size is number {
  return (
    typeof size === 'number' &&
    Number.isFinite(size) &&
    size > 0 &&
    size <= MAX_SHARED_IMAGE_BYTES
  );
}

function startsWithBytes(
  header: Uint8Array,
  offset: number,
  signature: readonly number[]
): boolean {
  if (header.length < offset + signature.length) {
    return false;
  }
  return signature.every((byte, index) => header[offset + index] === byte);
}

function hasImageMagicBytes(header: Uint8Array): boolean {
  if (header.length < 2) {
    return false;
  }
  if (startsWithBytes(header, 0, [0xff, 0xd8, 0xff])) {
    return true;
  }
  if (
    startsWithBytes(header, 0, [
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ])
  ) {
    return true;
  }
  if (
    startsWithBytes(header, 0, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(header, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return true;
  }
  if (
    startsWithBytes(header, 0, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(header, 0, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return true;
  }
  if (startsWithBytes(header, 0, [0x42, 0x4d])) {
    return true;
  }
  if (startsWithBytes(header, 4, [0x66, 0x74, 0x79, 0x70]) && header.length >= 12) {
    const brand = String.fromCharCode(
      header[8],
      header[9],
      header[10],
      header[11]
    );
    return ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'avif', 'avis'].includes(
      brand
    );
  }
  return false;
}

function toAdapterFileUri(fileUri: string): string {
  const trimmed = fileUri.trim();
  if (trimmed.startsWith('file://') || trimmed.startsWith('/')) {
    return encodeRawLocalPathToFileUri(trimmed);
  }
  return trimmed;
}

function createExpoFileSystemImageAdapter(): SharedImageFileAdapter {
  return {
    getSize: (fileUri: string) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fsModule = require('expo-file-system') as {
        File?: new (uri: string) => {
          readonly exists: boolean;
          readonly size: number;
        };
      };
      if (!fsModule.File) {
        throw new Error('File system module is unavailable.');
      }
      const canonicalUri = toAdapterFileUri(fileUri);
      const file = new fsModule.File(canonicalUri);
      if (!file.exists) {
        throw new Error('Shared image file does not exist.');
      }
      return file.size;
    },
    readHeader: async (fileUri: string, length: number) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fsModule = require('expo-file-system') as {
        FileMode?: {
          readonly ReadOnly?: unknown;
        };
        File?: new (uri: string) => {
          readonly exists: boolean;
          open: (mode?: unknown) => {
            offset: number | null;
            readBytes: (byteLength: number) => Promise<Uint8Array>;
            close: () => void;
          };
        };
      };
      if (!fsModule.File) {
        throw new Error('File system module is unavailable.');
      }
      const canonicalUri = toAdapterFileUri(fileUri);
      const file = new fsModule.File(canonicalUri);
      if (!file.exists) {
        throw new Error('Shared image file does not exist.');
      }
      const handle =
        fsModule.FileMode?.ReadOnly !== undefined
          ? file.open(fsModule.FileMode.ReadOnly)
          : file.open();
      try {
        return await handle.readBytes(length);
      } finally {
        handle.close();
      }
    },
  };
}

/**
 * Validates a shared file by its real size and first 32 bytes. The optional adapter
 * is for tests only; production uses expo-file-system and never reads the whole file.
 */
export async function validateSharedImageFile(
  fileUri: string,
  adapter: SharedImageFileAdapter = createExpoFileSystemImageAdapter()
): Promise<SharedImageValidationResult> {
  let size: number;
  try {
    size = await adapter.getSize(fileUri);
  } catch {
    return { valid: false, reason: 'unavailable' };
  }

  if (!Number.isFinite(size) || size <= 0) {
    return { valid: false, reason: 'empty' };
  }
  if (size > MAX_SHARED_IMAGE_BYTES) {
    return { valid: false, reason: 'oversized' };
  }

  try {
    const header = await adapter.readHeader(
      fileUri,
      SHARED_IMAGE_HEADER_BYTES
    );
    return hasImageMagicBytes(header)
      ? { valid: true }
      : { valid: false, reason: 'not_image' };
  } catch {
    return { valid: false, reason: 'unavailable' };
  }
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
    if (
      typeof file.size === 'number' &&
      !isValidMetadataSize(file.size)
    ) {
      continue;
    }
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
