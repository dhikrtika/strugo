import {
  deleteCachedReceiptImage,
  encodeRawLocalPathToFileUri,
  isAppOwnedCacheFileUri,
  isolateCachedReceiptImage,
  type ReceiptCacheStorage,
} from './receiptCache';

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
  });

  describe('deleteCachedReceiptImage', () => {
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
  });
});
