export interface ReceiptCacheStorage {
  readonly getCacheDirectoryUri: () => string | null;
  readonly deleteFile: (fileUri: string) => Promise<void> | void;
}

export type CachedReceiptCleanup = (imageUri: string) => Promise<boolean>;

const ENCODED_TRAVERSAL_PATTERN = /%(?:2e|2f|5c)/i;
const FORBIDDEN_EXTERNAL_PATH_PATTERNS = [
  /^\/storage\/emulated\//i,
  /^\/sdcard\//i,
  /^\/mnt\//i,
  /\/dcim\//i,
  /\/pictures\//i,
];

function normalizeLocalFileUriPath(rawUri: string): string | null {
  const trimmed = rawUri.trim();
  if (!trimmed.startsWith('file://')) {
    return null;
  }

  // Reject null bytes, backslashes, query/fragment, or percent-encoded separators/dots.
  if (
    trimmed.includes('\0') ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    ENCODED_TRAVERSAL_PATTERN.test(trimmed)
  ) {
    return null;
  }

  const pathPart = trimmed.slice('file://'.length);
  // Local file URIs must begin with a root slash (e.g. file:///data/...).
  if (!pathPart.startsWith('/')) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return null;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }

  const rawSegments = decoded.split('/');
  const normalizedSegments: string[] = [];
  for (const segment of rawSegments) {
    if (segment === '') {
      continue;
    }
    if (segment === '.' || segment === '..') {
      return null;
    }
    normalizedSegments.push(segment);
  }

  if (normalizedSegments.length === 0) {
    return null;
  }

  return `/${normalizedSegments.join('/')}`;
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
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fsModule = require('expo-file-system') as {
          File?: new (uri: string) => { exists: boolean; delete: () => void };
        };
        if (!fsModule.File) {
          return;
        }
        const file = new fsModule.File(fileUri);
        if (file.exists) {
          file.delete();
        }
      } catch {
        // Silently ignore filesystem errors and never log receipt file paths.
      }
    },
  };
}

const defaultReceiptCacheStorage = createExpoFileSystemStorage();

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
