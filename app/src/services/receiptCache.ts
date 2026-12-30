import { createRequestId } from '../utils/uuid';

export interface ReceiptCacheStorage {
  readonly getCacheDirectoryUri: () => string | null;
  readonly deleteFile: (fileUri: string) => Promise<void> | void;
  readonly moveFile?: (
    sourceUri: string,
    destinationUri: string
  ) => Promise<void> | void;
  readonly listCacheFileUris?: () =>
    | Promise<readonly string[]>
    | readonly string[];
}

export interface OrphanedQueuedReceiptCleanupOptions {
  readonly shouldSkipUri?: (fileUri: string) => Promise<boolean> | boolean;
}

export type CachedReceiptCleanup = (imageUri: string) => Promise<boolean>;
export type CachedReceiptIsolator = (
  imageUri: string,
  uniqueId?: string
) => Promise<string>;
export type OrphanedQueuedReceiptCleanup = () => Promise<number>;

const ENCODED_TRAVERSAL_PATTERN = /%(?:00|2e|2f|5c)/i;
const PERCENT_ENCODED_RUN_PATTERN = /(?:%[0-9a-fA-F]{2})+/g;
const QUEUED_RECEIPT_FILE_PREFIX = 'strugo-queued-';
const SAFE_EXTENSION_PATTERN = /(\.[a-z0-9]{1,8})$/i;
const FORBIDDEN_EXTERNAL_PATH_PATTERNS = [
  /^\/storage\/emulated\//i,
  /^\/sdcard\//i,
  /^\/mnt\//i,
  /\/dcim\//i,
  /\/pictures\//i,
];

function decodePathSegmentSafely(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Normalizes a local file:// URI or raw absolute filesystem path.
 * Supports unencoded filename characters (#, ?, %, spaces) emitted by expo-share-intent
 * while strictly blocking path traversal, encoded separators/dots, backslashes, and non-file URIs.
 */
function normalizeLocalFileUriPath(rawUri: string): string | null {
  const trimmed = rawUri.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Reject null bytes, backslashes, and percent-encoded dots, separators, or null bytes.
  if (
    trimmed.includes('\0') ||
    trimmed.includes('\\') ||
    ENCODED_TRAVERSAL_PATTERN.test(trimmed)
  ) {
    return null;
  }

  let pathPart: string;
  if (trimmed.startsWith('file://')) {
    pathPart = trimmed.slice('file://'.length);
    // Local file URIs must begin with a root slash (e.g. file:///data/...).
    if (!pathPart.startsWith('/')) {
      return null;
    }
  } else if (trimmed.startsWith('/')) {
    pathPart = trimmed;
  } else {
    return null;
  }

  const rawSegments = pathPart.split('/');
  const normalizedSegments: string[] = [];
  for (const segment of rawSegments) {
    if (segment === '') {
      continue;
    }
    if (segment === '.' || segment === '..') {
      return null;
    }

    const decodedSegment = decodePathSegmentSafely(segment);
    if (
      decodedSegment.includes('\0') ||
      decodedSegment.includes('\\') ||
      decodedSegment.includes('/') ||
      decodedSegment === '.' ||
      decodedSegment === '..'
    ) {
      return null;
    }

    normalizedSegments.push(decodedSegment);
  }

  if (normalizedSegments.length === 0) {
    return null;
  }

  return `/${normalizedSegments.join('/')}`;
}

function encodeFileUriSegment(segment: string): string {
  let result = '';
  let lastIndex = 0;

  for (const match of segment.matchAll(PERCENT_ENCODED_RUN_PATTERN)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      result += encodeURIComponent(segment.slice(lastIndex, matchIndex));
    }

    const token = match[0];
    try {
      decodeURIComponent(token);
      result += token;
    } catch {
      result += encodeURIComponent(token);
    }

    lastIndex = matchIndex + token.length;
  }

  if (lastIndex < segment.length) {
    result += encodeURIComponent(segment.slice(lastIndex));
  }

  return result;
}

function encodeRawPathStrictlyToFileUri(rawPathOrUri: string): string {
  const trimmed = rawPathOrUri.trim();
  const rawPath = trimmed.startsWith('file://')
    ? trimmed.slice('file://'.length)
    : trimmed;
  const encodedPath = rawPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `file://${encodedPath}`;
}

/**
 * Converts a raw local path or file:// URI into a percent-encoded file:// URI
 * so expo-file-system does not treat literal #, ?, or % filename characters as URL syntax,
 * while preserving already-encoded valid %XX sequences (such as %20) inside file:// URIs.
 */
export function encodeRawLocalPathToFileUri(rawPathOrUri: string): string {
  const trimmed = rawPathOrUri.trim();
  const isFileUri = trimmed.startsWith('file://');
  const rawPath = isFileUri ? trimmed.slice('file://'.length) : trimmed;
  const encodedPath = rawPath
    .split('/')
    .map((segment) =>
      isFileUri ? encodeFileUriSegment(segment) : encodeURIComponent(segment)
    )
    .join('/');
  return `file://${encodedPath}`;
}

/**
 * Returns true when two local file URIs or raw paths resolve to the same normalized path.
 */
export function areSameLocalFileUri(firstUri: string, secondUri: string): boolean {
  const firstNormalized = normalizeLocalFileUriPath(firstUri);
  const secondNormalized = normalizeLocalFileUriPath(secondUri);
  if (!firstNormalized || !secondNormalized) {
    return false;
  }
  return firstNormalized === secondNormalized;
}

/**
 * Returns true only when candidateUri points to a strict proper descendant file
 * inside the app-owned cache directory, rejecting external user storage and path traversal.
 */
export function isAppOwnedCacheFileUri(
  candidateUri: string,
  cacheDirectoryUri: string | null
): boolean {
  if (!cacheDirectoryUri) {
    return false;
  }

  const normalizedCacheRoot = normalizeLocalFileUriPath(cacheDirectoryUri);
  const normalizedCandidate = normalizeLocalFileUriPath(candidateUri);
  if (!normalizedCacheRoot || !normalizedCandidate) {
    return false;
  }

  for (const forbiddenPattern of FORBIDDEN_EXTERNAL_PATH_PATTERNS) {
    if (forbiddenPattern.test(normalizedCandidate)) {
      return false;
    }
  }

  const requiredPrefix = `${normalizedCacheRoot}/`;
  return (
    normalizedCandidate.startsWith(requiredPrefix) &&
    normalizedCandidate.length > requiredPrefix.length
  );
}

interface ExpoFileInstance {
  readonly exists: boolean;
  readonly delete: () => Promise<void> | void;
  readonly move?: (destination: ExpoFileInstance) => Promise<void> | void;
  readonly copy?: (destination: ExpoFileInstance) => Promise<void> | void;
}

interface ExpoDirectoryEntry {
  readonly uri?: string;
  readonly list?: () => readonly unknown[];
}

interface ExpoDirectoryInstance {
  readonly exists?: boolean;
  readonly list?: () => readonly ExpoDirectoryEntry[];
}

function resolveExistingExpoFile(
  FileCtor: new (uri: string) => ExpoFileInstance,
  fileUri: string
): ExpoFileInstance | null {
  const candidateUris = new Set<string>([encodeRawLocalPathToFileUri(fileUri)]);
  if (fileUri.startsWith('file://')) {
    candidateUris.add(fileUri);
    candidateUris.add(encodeRawPathStrictlyToFileUri(fileUri));
  }

  for (const candidateUri of candidateUris) {
    const candidateFile = new FileCtor(candidateUri);
    if (candidateFile.exists) {
      return candidateFile;
    }
  }

  return null;
}

function createExpoFileSystemStorage(): ReceiptCacheStorage {
  return {
    getCacheDirectoryUri: () => {
      try {
        // Lazy require keeps Jest and Expo Go from failing when the native FS module is absent.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fsModule = require('expo-file-system') as {
          Paths?: { cache?: { uri?: string } };
        };
        const uri = fsModule.Paths?.cache?.uri;
        return typeof uri === 'string' && uri.trim().length > 0 ? uri : null;
      } catch {
        return null;
      }
    },
    deleteFile: (fileUri: string) => {
      try {
        if (!normalizeLocalFileUriPath(fileUri)) {
          return;
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fsModule = require('expo-file-system') as {
          File?: new (uri: string) => ExpoFileInstance;
        };
        if (!fsModule.File) {
          return;
        }
        const existingFile = resolveExistingExpoFile(fsModule.File, fileUri);
        if (existingFile) {
          void existingFile.delete();
        }
      } catch {
        // Silently ignore filesystem errors and never log receipt file paths.
      }
    },
    moveFile: async (sourceUri: string, destinationUri: string) => {
      if (
        !normalizeLocalFileUriPath(sourceUri) ||
        !normalizeLocalFileUriPath(destinationUri)
      ) {
        throw new Error('Invalid cached receipt file URI.');
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fsModule = require('expo-file-system') as {
        File?: new (uri: string) => ExpoFileInstance;
      };
      if (!fsModule.File) {
        throw new Error('File system module is unavailable.');
      }

      const sourceFile = resolveExistingExpoFile(fsModule.File, sourceUri);
      if (!sourceFile) {
        throw new Error('Source cached receipt image does not exist.');
      }

      const destinationFile = new fsModule.File(
        encodeRawLocalPathToFileUri(destinationUri)
      );

      if (typeof sourceFile.move === 'function') {
        await sourceFile.move(destinationFile);
        return;
      }

      if (typeof sourceFile.copy === 'function') {
        await sourceFile.copy(destinationFile);
        try {
          await sourceFile.delete();
        } catch (deleteError) {
          try {
            await destinationFile.delete();
          } catch {
            // Best-effort rollback only; never log receipt file paths.
          }
          throw deleteError;
        }
        return;
      }

      throw new Error('File move/copy is unavailable.');
    },
    listCacheFileUris: () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fsModule = require('expo-file-system') as {
          Paths?: { cache?: { uri?: string } };
          Directory?: new (uri: string) => ExpoDirectoryInstance;
        };
        const cacheUri = fsModule.Paths?.cache?.uri;
        if (
          typeof cacheUri !== 'string' ||
          cacheUri.trim().length === 0 ||
          !fsModule.Directory
        ) {
          return [];
        }

        const directory = new fsModule.Directory(
          encodeRawLocalPathToFileUri(cacheUri)
        );
        if (
          directory.exists === false ||
          typeof directory.list !== 'function'
        ) {
          return [];
        }

        const entries = directory.list();
        const fileUris: string[] = [];
        for (const entry of entries) {
          if (!entry || typeof entry.uri !== 'string') {
            continue;
          }
          if (typeof entry.list === 'function') {
            continue;
          }
          fileUris.push(entry.uri);
        }
        return fileUris;
      } catch {
        // Silently ignore filesystem errors and never log receipt file paths.
        return [];
      }
    },
  };
}

const defaultReceiptCacheStorage = createExpoFileSystemStorage();

function extractSafeExtension(uri: string): string {
  const lastSegment = uri.trim().split('/').pop() ?? '';
  const match = SAFE_EXTENSION_PATTERN.exec(lastSegment);
  return match ? match[1].toLowerCase() : '';
}

function sanitizeUniqueId(candidate: string): string {
  const cleaned = candidate.replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.length > 0 ? cleaned : createRequestId();
}

/**
 * Moves an app-owned cached copy of a queued shared receipt image to a unique
 * filename inside the app cache directory so subsequent shares with the same
 * original filename cannot overwrite or delete it.
 * Refuses to touch any file outside the app cache directory and never logs paths.
 */
export async function isolateCachedReceiptImage(
  imageUri: string,
  uniqueId: string = createRequestId(),
  storage: ReceiptCacheStorage = defaultReceiptCacheStorage
): Promise<string> {
  const trimmedUri = imageUri.trim();
  const cacheDirectoryUri = storage.getCacheDirectoryUri();
  if (
    !cacheDirectoryUri ||
    !storage.moveFile ||
    !isAppOwnedCacheFileUri(trimmedUri, cacheDirectoryUri)
  ) {
    return trimmedUri;
  }

  const normalizedCacheDir = cacheDirectoryUri.trim().replace(/\/+$/, '');
  const safeId = sanitizeUniqueId(uniqueId);
  const safeExtension = extractSafeExtension(trimmedUri);
  const destinationUri = `${normalizedCacheDir}/${QUEUED_RECEIPT_FILE_PREFIX}${safeId}${safeExtension}`;

  if (!isAppOwnedCacheFileUri(destinationUri, cacheDirectoryUri)) {
    return trimmedUri;
  }

  try {
    await storage.moveFile(trimmedUri, destinationUri);
    return destinationUri;
  } catch {
    return trimmedUri;
  }
}

/**
 * Deletes an app-owned cached copy of a shared receipt image.
 * Refuses to touch any file outside the app cache directory and never logs paths.
 */
export async function deleteCachedReceiptImage(
  imageUri: string,
  storage: ReceiptCacheStorage = defaultReceiptCacheStorage
): Promise<boolean> {
  const cacheDirectoryUri = storage.getCacheDirectoryUri();
  if (!isAppOwnedCacheFileUri(imageUri, cacheDirectoryUri)) {
    return false;
  }

  try {
    await storage.deleteFile(imageUri.trim());
    return true;
  } catch {
    return false;
  }
}

export async function deleteCachedReceiptImages(
  imageUris: readonly string[],
  storage: ReceiptCacheStorage = defaultReceiptCacheStorage
): Promise<void> {
  const uniqueUris = new Set(
    imageUris.map((uri) => uri.trim()).filter((uri) => uri.length > 0)
  );
  for (const uri of uniqueUris) {
    await deleteCachedReceiptImage(uri, storage);
  }
}

function extractNormalizedBasename(normalizedPath: string): string {
  const lastSlashIndex = normalizedPath.lastIndexOf('/');
  return lastSlashIndex >= 0
    ? normalizedPath.slice(lastSlashIndex + 1)
    : normalizedPath;
}

/**
 * Sweeps orphaned app-owned cache files created for deferred receipt isolation
 * (whose basename starts with `strugo-queued-`) left behind after prior crashes.
 * Strictly ignores non-matching files and paths outside the app cache directory.
 */
export async function cleanupOrphanedQueuedReceiptImages(
  storage: ReceiptCacheStorage = defaultReceiptCacheStorage,
  options?: OrphanedQueuedReceiptCleanupOptions
): Promise<number> {
  const cacheDirectoryUri = storage.getCacheDirectoryUri();
  if (!cacheDirectoryUri || !storage.listCacheFileUris) {
    return 0;
  }

  let candidateUris: readonly string[];
  try {
    candidateUris = await storage.listCacheFileUris();
  } catch {
    return 0;
  }

  let deletedCount = 0;
  const seenUris = new Set<string>();
  for (const rawUri of candidateUris) {
    const trimmedUri = rawUri.trim();
    if (trimmedUri.length === 0 || seenUris.has(trimmedUri)) {
      continue;
    }
    seenUris.add(trimmedUri);

    if (!isAppOwnedCacheFileUri(trimmedUri, cacheDirectoryUri)) {
      continue;
    }

    const normalizedPath = normalizeLocalFileUriPath(trimmedUri);
    if (!normalizedPath) {
      continue;
    }

    const basename = extractNormalizedBasename(normalizedPath);
    if (!basename.startsWith(QUEUED_RECEIPT_FILE_PREFIX)) {
      continue;
    }

    if (options?.shouldSkipUri) {
      try {
        const shouldSkip = await options.shouldSkipUri(trimmedUri);
        if (shouldSkip) {
          continue;
        }
      } catch {
        continue;
      }
    }

    const deleted = await deleteCachedReceiptImage(trimmedUri, storage);
    if (deleted) {
      deletedCount += 1;
    }
  }

  return deletedCount;
}
