import { type ShareIntent } from 'expo-share-intent';

import {
  cleanupOrphanedQueuedReceiptImages,
  deleteCachedReceiptImage,
  encodeRawLocalPathToFileUri,
  isAppOwnedCacheFileUri,
  isolateCachedReceiptImage,
  type ReceiptCacheStorage,
} from './receiptCache';
import {
  extractAllSharedFileUris,
  extractSharedImage,
} from './shareIntent';

const APP_CACHE_URI = 'file:///data/user/0/com.strugo.app/cache/';

describe('receiptCache service', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('isAppOwnedCacheFileUri', () => {
    it('accepts files strictly inside the app cache directory', () => {
      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/IMG_12345.jpg',
          APP_CACHE_URI
        )
      ).toBe(true);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/shared/receipt-sample.png',
          APP_CACHE_URI
        )
      ).toBe(true);
    });

    it('accepts raw app-cache filenames containing #, ?, %, and spaces (both file:// and raw paths)', () => {
      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/bill#1.jpg',
          APP_CACHE_URI
        )
      ).toBe(true);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/struk?.jpg',
          APP_CACHE_URI
        )
      ).toBe(true);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/diskon 50%.jpg',
          APP_CACHE_URI
        )
      ).toBe(true);

      expect(
        isAppOwnedCacheFileUri(
          '/data/user/0/com.strugo.app/cache/bill#1.jpg',
          APP_CACHE_URI
        )
      ).toBe(true);

      expect(
        isAppOwnedCacheFileUri(
          '/data/user/0/com.strugo.app/cache/struk?.jpg',
          APP_CACHE_URI
        )
      ).toBe(true);

      expect(
        isAppOwnedCacheFileUri(
          '/data/user/0/com.strugo.app/cache/diskon 50%.jpg',
          APP_CACHE_URI
        )
      ).toBe(true);
    });

    it('rejects external user paths and content URIs even when filenames have special characters', () => {
      expect(
        isAppOwnedCacheFileUri(
          'content://media/external/images/media/42',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///storage/emulated/0/DCIM/Camera/IMG_001.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          '/storage/emulated/0/DCIM/Camera/bill#1.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///storage/emulated/0/Pictures/qris-receipt.png',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///sdcard/Download/diskon 50%.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          '/mnt/sdcard/struk?.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/files/user-doc.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);
    });

    it('rejects parent-directory traversal, encoded traversal, backslashes, cache root, and sibling prefixes', () => {
      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/../files/secret.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          '/data/user/0/com.strugo.app/cache/../files/bill#1.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/%2e%2e/files/secret.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/%2E%2E/files/diskon 50%.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/sub%2f..%2fsecret.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/sub%5c..%5csecret.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache\\..\\secret.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache2/receipt.jpg',
          APP_CACHE_URI
        )
      ).toBe(false);

      expect(isAppOwnedCacheFileUri(APP_CACHE_URI, APP_CACHE_URI)).toBe(false);
      expect(
        isAppOwnedCacheFileUri(
          '/data/user/0/com.strugo.app/cache',
          APP_CACHE_URI
        )
      ).toBe(false);
    });

    it('fails closed when cache directory is unavailable', () => {
      expect(
        isAppOwnedCacheFileUri(
          'file:///data/user/0/com.strugo.app/cache/receipt.jpg',
          null
        )
      ).toBe(false);
    });
  });

  describe('encodeRawLocalPathToFileUri', () => {
    it('percent-encodes #, ?, %, and spaces in raw local paths for file:// URIs', () => {
      expect(
        encodeRawLocalPathToFileUri(
          'file:///data/user/0/com.strugo.app/cache/bill#1.jpg'
        )
      ).toBe('file:///data/user/0/com.strugo.app/cache/bill%231.jpg');

      expect(
        encodeRawLocalPathToFileUri(
          'file:///data/user/0/com.strugo.app/cache/struk?.jpg'
        )
      ).toBe('file:///data/user/0/com.strugo.app/cache/struk%3F.jpg');

      expect(
        encodeRawLocalPathToFileUri(
          '/data/user/0/com.strugo.app/cache/diskon 50%.jpg'
        )
      ).toBe('file:///data/user/0/com.strugo.app/cache/diskon%2050%25.jpg');
    });

    it('preserves already-encoded %20 and valid %XX sequences in file:// URIs without double-encoding while still encoding unencoded characters', () => {
      expect(
        encodeRawLocalPathToFileUri(
          'file:///data/user/0/com.strugo.app/cache%20dir/receipt.jpg'
        )
      ).toBe('file:///data/user/0/com.strugo.app/cache%20dir/receipt.jpg');

      expect(
        encodeRawLocalPathToFileUri(
          'file:///data/user/0/com.strugo.app/cache%20dir/bill#1.jpg'
        )
      ).toBe('file:///data/user/0/com.strugo.app/cache%20dir/bill%231.jpg');

      expect(
        encodeRawLocalPathToFileUri(
          'file:///data/user/0/com.strugo.app/cache%20dir/caf%C3%A9.jpg'
        )
      ).toBe('file:///data/user/0/com.strugo.app/cache%20dir/caf%C3%A9.jpg');

      expect(
        encodeRawLocalPathToFileUri(
          '/data/user/0/com.strugo.app/cache dir/diskon 50%.jpg'
        )
      ).toBe(
        'file:///data/user/0/com.strugo.app/cache%20dir/diskon%2050%25.jpg'
      );
    });
  });

  describe('deleteCachedReceiptImage', () => {
    it('returns true when an injected deleteFile succeeds', async () => {
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: () => true,
      };

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/IMG_success.jpg',
          storage
        )
      ).resolves.toBe(true);
    });

    it('returns false when an injected deleteFile throws', async () => {
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: () => {
          throw new Error('delete failed');
        },
      };

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/IMG_locked.jpg',
          storage
        )
      ).resolves.toBe(false);
    });

    it('returns false when an injected deleteFile reports failure', async () => {
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: () => false,
      };

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/IMG_failed.jpg',
          storage
        )
      ).resolves.toBe(false);
    });

    it('treats an already-missing injected file as successfully cleaned', async () => {
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: () => true,
      };

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/IMG_missing.jpg',
          storage
        )
      ).resolves.toBe(true);
    });

    it('returns false when Expo File.delete throws for an existing cache file', async () => {
      class MockLockedFile {
        readonly uri: string;
        readonly exists = true;

        constructor(uri: string) {
          this.uri = uri;
        }

        delete(): void {
          throw new Error('locked file');
        }
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: APP_CACHE_URI } },
        File: MockLockedFile,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshModule = require('./receiptCache') as typeof import('./receiptCache');
        const lockedUri =
          'file:///data/user/0/com.strugo.app/cache/IMG_locked.jpg';

        expect(freshModule).not.toHaveProperty(
          'createExpoReceiptCacheStorage'
        );
        await expect(
          freshModule.deleteCachedReceiptImage(lockedUri)
        ).resolves.toBe(false);
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });

    it('returns true for already-missing Expo cache files', async () => {
      class MockMissingFile {
        readonly uri: string;
        readonly exists = false;

        constructor(uri: string) {
          this.uri = uri;
        }

        delete(): void {}
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: APP_CACHE_URI } },
        File: MockMissingFile,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshModule = require('./receiptCache') as typeof import('./receiptCache');

        await expect(
          freshModule.deleteCachedReceiptImage(
            'file:///data/user/0/com.strugo.app/cache/IMG_missing.jpg'
          )
        ).resolves.toBe(true);
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });

    it('returns false when Expo File.delete rejects for an existing cache file', async () => {
      class MockAsyncFailureFile {
        readonly uri: string;
        readonly exists = true;

        constructor(uri: string) {
          this.uri = uri;
        }

        delete(): Promise<void> {
          return Promise.reject(new Error('async delete failed'));
        }
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: APP_CACHE_URI } },
        File: MockAsyncFailureFile,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshModule = require('./receiptCache') as typeof import('./receiptCache');
        const failedUri =
          'file:///data/user/0/com.strugo.app/cache/IMG_async_failure.jpg';

        await expect(
          freshModule.deleteCachedReceiptImage(failedUri)
        ).resolves.toBe(false);
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });

    it('deletes an app-owned cached file and returns true', async () => {
      const deleteFile = jest.fn();
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile,
      };

      const deleted = await deleteCachedReceiptImage(
        'file:///data/user/0/com.strugo.app/cache/IMG_001.jpg',
        storage
      );

      expect(deleted).toBe(true);
      expect(deleteFile).toHaveBeenCalledTimes(1);
      expect(deleteFile).toHaveBeenCalledWith(
        'file:///data/user/0/com.strugo.app/cache/IMG_001.jpg'
      );
    });

    it('deletes app-owned cached files named bill#1.jpg, struk?.jpg, and diskon 50%.jpg', async () => {
      const deleteFile = jest.fn();
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile,
      };

      const specialUris = [
        'file:///data/user/0/com.strugo.app/cache/bill#1.jpg',
        'file:///data/user/0/com.strugo.app/cache/struk?.jpg',
        'file:///data/user/0/com.strugo.app/cache/diskon 50%.jpg',
        '/data/user/0/com.strugo.app/cache/diskon 50%.jpg',
      ];

      for (const uri of specialUris) {
        await expect(deleteCachedReceiptImage(uri, storage)).resolves.toBe(
          true
        );
      }

      expect(deleteFile).toHaveBeenCalledTimes(specialUris.length);
      for (const uri of specialUris) {
        expect(deleteFile).toHaveBeenCalledWith(uri);
      }
    });

    it('never deletes external user files or traversal paths', async () => {
      const deleteFile = jest.fn();
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile,
      };

      await expect(
        deleteCachedReceiptImage(
          'file:///storage/emulated/0/DCIM/Camera/original.jpg',
          storage
        )
      ).resolves.toBe(false);

      await expect(
        deleteCachedReceiptImage(
          'content://media/external/images/media/99',
          storage
        )
      ).resolves.toBe(false);

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/../files/keep.jpg',
          storage
        )
      ).resolves.toBe(false);

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/%2e%2e/files/bill#1.jpg',
          storage
        )
      ).resolves.toBe(false);

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache2/diskon 50%.jpg',
          storage
        )
      ).resolves.toBe(false);

      expect(deleteFile).not.toHaveBeenCalled();
    });

    it('swallows deletion failures silently without logging filenames or paths', async () => {
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: () => {
          throw new Error('unlink failed for secret-receipt-name.jpg');
        },
      };

      await expect(
        deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/secret-receipt-name.jpg',
          storage
        )
      ).resolves.toBe(false);

      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('never confuses a space filename (receipt%201.jpg) with a literal %20 filename (receipt%25201.jpg)', async () => {
      const existingFiles = new Set<string>([
        'file:///data/user/0/com.strugo.app/cache/receipt%25201.jpg',
      ]);
      const deletedUris: string[] = [];

      class MockDistinctFile {
        readonly uri: string;

        constructor(uri: string) {
          this.uri = uri;
        }

        get exists(): boolean {
          return existingFiles.has(this.uri);
        }

        delete() {
          deletedUris.push(this.uri);
          existingFiles.delete(this.uri);
        }
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: APP_CACHE_URI } },
        File: MockDistinctFile,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshModule = require('./receiptCache') as typeof import('./receiptCache');

        // Targeting the space file via file:// URI (receipt%201.jpg) MUST NOT fall back to receipt%25201.jpg!
        await freshModule.deleteCachedReceiptImage(
          'file:///data/user/0/com.strugo.app/cache/receipt%201.jpg'
        );
        expect(deletedUris).toEqual([]);
        expect(
          existingFiles.has(
            'file:///data/user/0/com.strugo.app/cache/receipt%25201.jpg'
          )
        ).toBe(true);

        // Targeting the space file via raw path (/cache/receipt 1.jpg) MUST NOT touch receipt%25201.jpg!
        await freshModule.deleteCachedReceiptImage(
          '/data/user/0/com.strugo.app/cache/receipt 1.jpg'
        );
        expect(deletedUris).toEqual([]);

        // Now add ONLY the space file and verify targeting literal %20 raw path does NOT touch the space file!
        existingFiles.clear();
        existingFiles.add(
          'file:///data/user/0/com.strugo.app/cache/receipt%201.jpg'
        );

        await freshModule.deleteCachedReceiptImage(
          '/data/user/0/com.strugo.app/cache/receipt%201.jpg'
        );
        expect(deletedUris).toEqual([]);
        expect(
          existingFiles.has(
            'file:///data/user/0/com.strugo.app/cache/receipt%201.jpg'
          )
        ).toBe(true);

        // Targeting the exact raw path for the space file deletes ONLY that file.
        await freshModule.deleteCachedReceiptImage(
          '/data/user/0/com.strugo.app/cache/receipt 1.jpg'
        );
        expect(deletedUris).toEqual([
          'file:///data/user/0/com.strugo.app/cache/receipt%201.jpg',
        ]);
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });

    it('isolates and cleans up an Android-shared file literally named struk%201.jpg alone and alongside struk 1.jpg without cross-touching', async () => {
      const literalPercentUri =
        'file:///data/user/0/com.strugo.app/cache/struk%25201.jpg';
      const spaceUri =
        'file:///data/user/0/com.strugo.app/cache/struk%201.jpg';

      const androidLiteralPercentIntent: ShareIntent = {
        type: 'media',
        text: null,
        webUrl: null,
        files: [
          {
            path: 'file:///data/user/0/com.strugo.app/cache/struk%201.jpg',
            mimeType: 'image/jpeg',
            fileName: 'struk%201.jpg',
            size: 4096,
            width: 1080,
            height: 1920,
            duration: null,
          },
        ],
      };

      const androidSpaceIntent: ShareIntent = {
        type: 'media',
        text: null,
        webUrl: null,
        files: [
          {
            path: 'file:///data/user/0/com.strugo.app/cache/struk 1.jpg',
            mimeType: 'image/jpeg',
            fileName: 'struk 1.jpg',
            size: 4096,
            width: 1080,
            height: 1920,
            duration: null,
          },
        ],
      };

      const existingFiles = new Set<string>([literalPercentUri]);
      const accessedUris: string[] = [];

      class MockIsolatedFile {
        readonly uri: string;

        constructor(uri: string) {
          this.uri = uri;
          accessedUris.push(uri);
        }

        get exists(): boolean {
          return existingFiles.has(this.uri);
        }

        move(destination: MockIsolatedFile) {
          existingFiles.delete(this.uri);
          existingFiles.add(destination.uri);
        }

        delete() {
          existingFiles.delete(this.uri);
        }
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: APP_CACHE_URI } },
        File: MockIsolatedFile,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshCache = require('./receiptCache') as typeof import('./receiptCache');

        // Case 1: struk%201.jpg alone — must isolate and delete via struk%25201.jpg without ever probing struk%201.jpg.
        const extractedAlone = extractSharedImage(androidLiteralPercentIntent);
        expect(extractedAlone?.uri).toBe(literalPercentUri);
        expect(extractAllSharedFileUris(androidLiteralPercentIntent)).toEqual([
          literalPercentUri,
        ]);

        const isolatedAlone = await freshCache.isolateCachedReceiptImage(
          extractedAlone!.uri,
          'lit-only-1'
        );
        expect(isolatedAlone).toBe(
          'file:///data/user/0/com.strugo.app/cache/strugo-queued-lit-only-1.jpg'
        );
        expect(accessedUris).not.toContain(spaceUri);
        expect(existingFiles.has(literalPercentUri)).toBe(false);
        expect(existingFiles.has(isolatedAlone)).toBe(true);

        await expect(
          freshCache.deleteCachedReceiptImage(isolatedAlone)
        ).resolves.toBe(true);
        expect(existingFiles.size).toBe(0);

        // Case 2: Both struk%201.jpg (literal %20) and struk 1.jpg (space) exist together.
        existingFiles.add(literalPercentUri);
        existingFiles.add(spaceUri);

        // Deleting struk%201.jpg MUST delete ONLY struk%25201.jpg and keep struk 1.jpg intact.
        const extractedLiteral = extractSharedImage(
          androidLiteralPercentIntent
        );
        await expect(
          freshCache.deleteCachedReceiptImage(extractedLiteral!.uri)
        ).resolves.toBe(true);
        expect(existingFiles.has(literalPercentUri)).toBe(false);
        expect(existingFiles.has(spaceUri)).toBe(true);

        // Re-add literal file; operating on struk 1.jpg MUST touch ONLY struk%201.jpg and keep struk%25201.jpg intact.
        existingFiles.add(literalPercentUri);
        const extractedSpace = extractSharedImage(androidSpaceIntent);
        expect(extractedSpace?.uri).toBe(spaceUri);
        await expect(
          freshCache.deleteCachedReceiptImage(extractedSpace!.uri)
        ).resolves.toBe(true);
        expect(existingFiles.has(spaceUri)).toBe(false);
        expect(existingFiles.has(literalPercentUri)).toBe(true);
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });
  });

  describe('isolateCachedReceiptImage', () => {
    it('moves an app-owned cached image to a unique cache path preserving its extension', async () => {
      const moveFile = jest.fn();
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: jest.fn(),
        moveFile,
      };

      const isolatedUri = await isolateCachedReceiptImage(
        'file:///data/user/0/com.strugo.app/cache/IMG_001.jpg',
        'queued-id-1',
        storage
      );

      expect(isolatedUri).toBe(
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-queued-id-1.jpg'
      );
      expect(moveFile).toHaveBeenCalledTimes(1);
      expect(moveFile).toHaveBeenCalledWith(
        'file:///data/user/0/com.strugo.app/cache/IMG_001.jpg',
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-queued-id-1.jpg'
      );
    });

    it('refuses to move external user files or traversal paths and returns the original URI untouched', async () => {
      const moveFile = jest.fn();
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: jest.fn(),
        moveFile,
      };

      const externalUri =
        'file:///storage/emulated/0/DCIM/Camera/IMG_001.jpg';
      await expect(
        isolateCachedReceiptImage(externalUri, 'queued-id-2', storage)
      ).resolves.toBe(externalUri);

      const traversalUri =
        'file:///data/user/0/com.strugo.app/cache/../files/secret.jpg';
      await expect(
        isolateCachedReceiptImage(traversalUri, 'queued-id-3', storage)
      ).resolves.toBe(traversalUri);

      expect(moveFile).not.toHaveBeenCalled();
    });

    it('moves files inside a percent-encoded cache%20dir without %2520 double-encoding and rejects encoded traversal', async () => {
      const encodedCacheDir = 'file:///data/user/0/com.strugo.app/cache%20dir/';
      const sourceUri =
        'file:///data/user/0/com.strugo.app/cache%20dir/receipt.jpg';
      const constructedUris: string[] = [];
      const movedDestinations: string[] = [];

      class MockExpoFile {
        readonly uri: string;
        readonly exists: boolean;

        constructor(uri: string) {
          this.uri = uri;
          constructedUris.push(uri);
          this.exists = uri === sourceUri;
        }

        move(destination: MockExpoFile) {
          movedDestinations.push(destination.uri);
        }

        delete() {
          // noop
        }
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: encodedCacheDir } },
        File: MockExpoFile,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshModule = require('./receiptCache') as typeof import('./receiptCache');

        const isolatedUri = await freshModule.isolateCachedReceiptImage(
          sourceUri,
          'queued-space-1'
        );

        expect(isolatedUri).toBe(
          'file:///data/user/0/com.strugo.app/cache%20dir/strugo-queued-queued-space-1.jpg'
        );
        expect(movedDestinations).toEqual([
          'file:///data/user/0/com.strugo.app/cache%20dir/strugo-queued-queued-space-1.jpg',
        ]);
        expect(
          constructedUris.some((uri) => uri.includes('%2520'))
        ).toBe(false);

        // Encoded traversal inside cache%20dir must still be rejected.
        for (const traversalUri of [
          'file:///data/user/0/com.strugo.app/cache%20dir/%2e%2e/files/secret.jpg',
          'file:///data/user/0/com.strugo.app/cache%20dir/sub%2f..%2fsecret.jpg',
          'file:///data/user/0/com.strugo.app/cache%20dir/sub%5c..%5csecret.jpg',
          'file:///data/user/0/com.strugo.app/cache%20dir/bad%00.jpg',
        ]) {
          expect(
            freshModule.isAppOwnedCacheFileUri(traversalUri, encodedCacheDir)
          ).toBe(false);
        }
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });

    it('rolls back the copied destination file when sourceFile.delete throws in the copy fallback', async () => {
      const sourceUri =
        'file:///data/user/0/com.strugo.app/cache/receipt-copy-fallback.jpg';
      const expectedDestinationUri =
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-rollback-1.jpg';
      const copiedDestinations: string[] = [];
      const deletedUris: string[] = [];

      class MockCopyOnlyFile {
        readonly uri: string;
        exists: boolean;

        constructor(uri: string) {
          this.uri = uri;
          this.exists = uri === sourceUri;
        }

        copy(destination: MockCopyOnlyFile) {
          copiedDestinations.push(destination.uri);
          destination.exists = true;
        }

        delete() {
          if (this.uri === sourceUri) {
            throw new Error('EPERM deleting source');
          }
          deletedUris.push(this.uri);
          this.exists = false;
        }
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: APP_CACHE_URI } },
        File: MockCopyOnlyFile,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshModule = require('./receiptCache') as typeof import('./receiptCache');

        const resultUri = await freshModule.isolateCachedReceiptImage(
          sourceUri,
          'rollback-1'
        );

        expect(resultUri).toBe(sourceUri);
        expect(copiedDestinations).toEqual([expectedDestinationUri]);
        expect(deletedUris).toEqual([expectedDestinationUri]);
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });
  });

  describe('cleanupOrphanedQueuedReceiptImages', () => {
    it('continues after delete throws or returns false and counts only successful deletions', async () => {
      const failedUri =
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-failed.jpg';
      const falseUri =
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-false.png';
      const deletedUri =
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-deleted.jpg';
      const attemptedUris: string[] = [];
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile: (uri) => {
          attemptedUris.push(uri);
          if (uri === failedUri) {
            throw new Error('locked');
          }
          if (uri === falseUri) {
            return false;
          }
          return true;
        },
        listCacheFileUris: () => [failedUri, falseUri, deletedUri],
      };

      await expect(
        cleanupOrphanedQueuedReceiptImages(storage)
      ).resolves.toBe(1);
      expect(attemptedUris).toEqual([failedUri, falseUri, deletedUri]);
    });

    it('deletes only app-owned cache files starting with strugo-queued- and ignores other files or external paths', async () => {
      const deleteFile = jest.fn();
      const storage: ReceiptCacheStorage = {
        getCacheDirectoryUri: () => APP_CACHE_URI,
        deleteFile,
        listCacheFileUris: () => [
          'file:///data/user/0/com.strugo.app/cache/strugo-queued-orphan-1.jpg',
          'file:///data/user/0/com.strugo.app/cache/strugo-queued-orphan-2.png',
          'file:///data/user/0/com.strugo.app/cache/IMG_12345.jpg',
          'file:///data/user/0/com.strugo.app/cache/notes.txt',
          'file:///storage/emulated/0/DCIM/Camera/strugo-queued-external.jpg',
          'file:///data/user/0/com.strugo.app/cache/../files/strugo-queued-escape.jpg',
          'file:///data/user/0/com.strugo.app/cache2/strugo-queued-sibling.jpg',
        ],
      };

      const deletedCount = await cleanupOrphanedQueuedReceiptImages(storage);

      expect(deletedCount).toBe(2);
      expect(deleteFile).toHaveBeenCalledTimes(2);
      expect(deleteFile).toHaveBeenCalledWith(
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-orphan-1.jpg'
      );
      expect(deleteFile).toHaveBeenCalledWith(
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-orphan-2.png'
      );
    });

    it('skips queued files protected by shouldSkipUri and lists via expo-file-system Directory safely', async () => {
      const deletedUris: string[] = [];
      const activeUri =
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-active.jpg';
      const orphanUri =
        'file:///data/user/0/com.strugo.app/cache/strugo-queued-old.jpg';
      const normalUri =
        'file:///data/user/0/com.strugo.app/cache/regular-photo.jpg';

      class MockExpoFile {
        readonly uri: string;
        readonly exists = true;

        constructor(uri: string) {
          this.uri = uri;
        }

        delete() {
          deletedUris.push(this.uri);
        }
      }

      class MockExpoDirectory {
        readonly uri: string;
        readonly exists = true;

        constructor(uri: string) {
          this.uri = uri;
        }

        list() {
          return [
            new MockExpoFile(activeUri),
            new MockExpoFile(orphanUri),
            new MockExpoFile(normalUri),
            new MockExpoDirectory(
              'file:///data/user/0/com.strugo.app/cache/strugo-queued-subdir'
            ),
          ];
        }
      }

      jest.resetModules();
      jest.doMock('expo-file-system', () => ({
        Paths: { cache: { uri: APP_CACHE_URI } },
        File: MockExpoFile,
        Directory: MockExpoDirectory,
      }));

      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const freshModule = require('./receiptCache') as typeof import('./receiptCache');

        const deletedCount =
          await freshModule.cleanupOrphanedQueuedReceiptImages(undefined, {
            shouldSkipUri: (uri) => uri === activeUri,
          });

        expect(deletedCount).toBe(1);
        expect(deletedUris).toEqual([orphanUri]);
      } finally {
        jest.dontMock('expo-file-system');
        jest.resetModules();
      }
    });
  });
});
