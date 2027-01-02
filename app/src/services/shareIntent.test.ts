import { type ShareIntent } from 'expo-share-intent';
import { Platform } from 'react-native';

import {
  extractAllSharedFileUris,
  extractSharedImage,
  getShareIntentFingerprint,
  MAX_SHARED_IMAGE_BYTES,
  normalizeSharedFileUri,
  validateSharedImageFile,
} from './shareIntent';

describe('shareIntent helpers', () => {
  it('rejects metadata with non-positive or oversized file sizes', () => {
    for (const size of [0, -1, Number.NaN, MAX_SHARED_IMAGE_BYTES + 1]) {
      const intent: ShareIntent = {
        type: 'media',
        text: null,
        webUrl: null,
        files: [
          {
            path: 'file:///cache/struk.jpg',
            mimeType: 'image/jpeg',
            fileName: 'struk.jpg',
            size,
            width: 1080,
            height: 1920,
            duration: null,
          },
        ],
      };
      expect(extractSharedImage(intent)).toBeNull();
    }
  });

  it('extracts the first shared image URI from an Android image share intent', () => {
    const intent: ShareIntent = {
      type: 'media',
      text: null,
      webUrl: null,
      files: [
        {
          path: 'file:///data/user/0/com.strugo.app/cache/sample-receipt.jpg',
          mimeType: 'image/jpeg',
          fileName: 'sample-receipt.jpg',
          size: 120000,
          width: 1080,
          height: 1920,
          duration: null,
        },
      ],
    };

    expect(extractSharedImage(intent)).toEqual({
      uri: 'file:///data/user/0/com.strugo.app/cache/sample-receipt.jpg',
      mimeType: 'image/jpeg',
      fileName: 'sample-receipt.jpg',
    });
  });

  it('returns null for non-image files or text shares', () => {
    const videoIntent: ShareIntent = {
      type: 'media',
      text: null,
      webUrl: null,
      files: [
        {
          path: 'file:///cache/clip.mp4',
          mimeType: 'video/mp4',
          fileName: 'clip.mp4',
          size: 500000,
          width: 1080,
          height: 1920,
          duration: 5000,
        },
      ],
    };

    const textIntent: ShareIntent = {
      type: 'text',
      text: 'Hello Strugo',
      webUrl: null,
      files: null,
    };

    expect(extractSharedImage(videoIntent)).toBeNull();
    expect(extractSharedImage(textIntent)).toBeNull();
    expect(extractSharedImage(null)).toBeNull();
  });

  it('collects all shared file URIs and builds deterministic fingerprints', () => {
    const intent: ShareIntent = {
      type: 'media',
      text: null,
      webUrl: null,
      files: [
        {
          path: 'file:///cache/first.jpg',
          mimeType: 'image/jpeg',
          fileName: 'first.jpg',
          size: 1024,
          width: 800,
          height: 600,
          duration: null,
        },
        {
          path: 'file:///cache/second.pdf',
          mimeType: 'application/pdf',
          fileName: 'second.pdf',
          size: 2048,
          width: null,
          height: null,
          duration: null,
        },
      ],
    };

    expect(extractAllSharedFileUris(intent)).toEqual([
      'file:///cache/first.jpg',
      'file:///cache/second.pdf',
    ]);
    expect(getShareIntentFingerprint(intent)).toBe(
      getShareIntentFingerprint({ ...intent, files: [...(intent.files ?? [])] })
    );
    expect(getShareIntentFingerprint(null)).toBe('');
  });

  it('percent-encodes raw Android filePath URIs once (including literal %20 filenames) without double-encoding already-encoded URIs', () => {
    const literalPercentAndroidIntent: ShareIntent = {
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

    expect(extractSharedImage(literalPercentAndroidIntent)).toEqual({
      uri: 'file:///data/user/0/com.strugo.app/cache/struk%25201.jpg',
      mimeType: 'image/jpeg',
      fileName: 'struk%201.jpg',
    });
    expect(extractAllSharedFileUris(literalPercentAndroidIntent)).toEqual([
      'file:///data/user/0/com.strugo.app/cache/struk%25201.jpg',
    ]);

    const spaceAndroidIntent: ShareIntent = {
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

    expect(extractSharedImage(spaceAndroidIntent)?.uri).toBe(
      'file:///data/user/0/com.strugo.app/cache/struk%201.jpg'
    );
    expect(extractAllSharedFileUris(spaceAndroidIntent)).toEqual([
      'file:///data/user/0/com.strugo.app/cache/struk%201.jpg',
    ]);

    // Already percent-encoded URIs (e.g. iOS URL.absoluteString) must NOT be double-encoded.
    const alreadyEncodedIntent: ShareIntent = {
      type: 'media',
      text: null,
      webUrl: null,
      files: [
        {
          path: 'file:///var/mobile/cache/struk%201.jpg',
          mimeType: 'image/jpeg',
          fileName: 'struk 1.jpg',
          size: 4096,
          width: 1080,
          height: 1920,
          duration: null,
        },
        {
          path: 'file:///var/mobile/cache/struk%25201.jpg',
          mimeType: 'image/jpeg',
          fileName: 'struk%201.jpg',
          size: 4096,
          width: 1080,
          height: 1920,
          duration: null,
        },
      ],
    };

    expect(extractAllSharedFileUris(alreadyEncodedIntent)).toEqual([
      'file:///var/mobile/cache/struk%201.jpg',
      'file:///var/mobile/cache/struk%25201.jpg',
    ]);
  });

  it('normalizes a raw Android filePath with spaces and special characters once', () => {
    const originalPlatform = Platform.OS;
    try {
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: 'android',
      });
      expect(
        normalizeSharedFileUri({
          path: 'file:///data/user/0/com.strugo.app/cache/struk #1 100%?.jpg',
          mimeType: 'image/jpeg',
          fileName: 'struk #1 100%?.jpg',
          size: 4096,
          width: 1080,
          height: 1920,
          duration: null,
        })
      ).toBe(
        'file:///data/user/0/com.strugo.app/cache/struk%20%231%20100%25%3F.jpg'
      );
    } finally {
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: originalPlatform,
      });
    }
  });

  it('validates real JPEG, PNG, WebP, GIF, and HEIC headers with bounded reads', async () => {
    const headers: Record<string, number[]> = {
      jpeg: [0xff, 0xd8, 0xff, 0xe0],
      png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      webp: [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
      gif87: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61],
      gif89: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
      bmp: [0x42, 0x4d],
      heic: [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63],
      avif: [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66],
    };

    for (const [name, bytes] of Object.entries(headers)) {
      let readLength = 0;
      const result = await validateSharedImageFile(`file:///cache/${name}.img`, {
        getSize: () => 4096,
        readHeader: async (_uri, length) => {
          readLength = length;
          return new Uint8Array(bytes);
        },
      });
      expect(result.valid).toBe(true);
      expect(readLength).toBeLessThanOrEqual(32);
    }
  });

  it('rejects oversized, empty, and spoofed non-image files', async () => {
    const oversize = await validateSharedImageFile('file:///cache/huge.jpg', {
      getSize: () => MAX_SHARED_IMAGE_BYTES + 1,
      readHeader: async () => new Uint8Array([0xff, 0xd8, 0xff]),
    });
    expect(oversize.valid).toBe(false);
    if (!oversize.valid) {
      expect(oversize.reason).toBe('oversized');
    }

    const empty = await validateSharedImageFile('file:///cache/empty.jpg', {
      getSize: () => 0,
      readHeader: async () => new Uint8Array(),
    });
    expect(empty.valid).toBe(false);
    if (!empty.valid) {
      expect(empty.reason).toBe('empty');
    }

    const spoofedHeaders = [
      [0x25, 0x50, 0x44, 0x46],
      [0x50, 0x4b, 0x03, 0x04],
      [0x3c, 0x73, 0x76, 0x67],
      [0x3c, 0x21, 0x44, 0x4f, 0x43, 0x54, 0x59, 0x50, 0x45],
      [0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x20, 0x74, 0x65, 0x78, 0x74],
    ];
    for (const header of spoofedHeaders) {
      let headerRead = false;
      const result = await validateSharedImageFile(
        'file:///cache/fake.jpg',
        {
          getSize: () => 4096,
          readHeader: async (_uri, length) => {
            headerRead = length <= 32;
            return new Uint8Array(header);
          },
        }
      );
      expect(result.valid).toBe(false);
      if (!result.valid) {
        expect(result.reason).toBe('not_image');
      }
      expect(headerRead).toBe(true);
    }
  });

  it('returns unavailable when getSize or readHeader throws without relying on NODE_ENV', async () => {
    const sizeFailure = await validateSharedImageFile('file:///cache/missing.jpg', {
      getSize: () => {
        throw new Error('ENOENT');
      },
      readHeader: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    });
    expect(sizeFailure).toEqual({ valid: false, reason: 'unavailable' });

    const headerFailure = await validateSharedImageFile('file:///cache/unreadable.jpg', {
      getSize: () => 4096,
      readHeader: async () => {
        throw new Error('EACCES');
      },
    });
    expect(headerFailure).toEqual({ valid: false, reason: 'unavailable' });
  });

  it('returns unavailable via the default expo-file-system adapter when File reports exists: false', async () => {
    class MissingMockFile {
      readonly exists = false;
      readonly size = 0;

      constructor(readonly uri: string) {}
    }

    jest.resetModules();
    jest.doMock('expo-file-system', () => ({
      File: MissingMockFile,
      FileMode: { ReadOnly: 'r' },
    }));

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const freshShareIntent = require('./shareIntent') as typeof import('./shareIntent');
      const result = await freshShareIntent.validateSharedImageFile(
        'file:///data/user/0/com.strugo.app/cache/missing.jpg'
      );
      expect(result).toEqual({ valid: false, reason: 'unavailable' });
    } finally {
      jest.dontMock('expo-file-system');
      jest.resetModules();
    }
  });

  it('opens FileHandle in FileMode.ReadOnly when available and always closes it in finally', async () => {
    const openModes: unknown[] = [];
    let closeCount = 0;
    let shouldThrowOnRead = false;

    class ReadOnlyMockFile {
      readonly exists = true;
      readonly size = 4096;

      constructor(readonly uri: string) {}

      open(mode?: unknown) {
        openModes.push(mode);
        return {
          offset: 0,
          readBytes: async (byteLength: number) => {
            expect(byteLength).toBeLessThanOrEqual(32);
            if (shouldThrowOnRead) {
              throw new Error('read failed');
            }
            return new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
          },
          close: () => {
            closeCount += 1;
          },
        };
      }
    }

    jest.resetModules();
    jest.doMock('expo-file-system', () => ({
      File: ReadOnlyMockFile,
      FileMode: { ReadOnly: 'r' },
    }));

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const freshShareIntent = require('./shareIntent') as typeof import('./shareIntent');

      const validResult = await freshShareIntent.validateSharedImageFile(
        'file:///data/user/0/com.strugo.app/cache/ok.jpg'
      );
      expect(validResult).toEqual({ valid: true });
      expect(openModes).toEqual(['r']);
      expect(closeCount).toBe(1);

      shouldThrowOnRead = true;
      const failedResult = await freshShareIntent.validateSharedImageFile(
        'file:///data/user/0/com.strugo.app/cache/broken.jpg'
      );
      expect(failedResult).toEqual({ valid: false, reason: 'unavailable' });
      expect(openModes).toEqual(['r', 'r']);
      expect(closeCount).toBe(2);
    } finally {
      jest.dontMock('expo-file-system');
      jest.resetModules();
    }

    // Falls back to file.open() without arguments when FileMode is absent, still closing in finally.
    const fallbackOpenArgCounts: number[] = [];
    let fallbackCloseCount = 0;

    class FallbackMockFile {
      readonly exists = true;
      readonly size = 2048;

      constructor(readonly uri: string) {}

      open(...args: unknown[]) {
        fallbackOpenArgCounts.push(args.length);
        return {
          offset: 0,
          readBytes: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          close: () => {
            fallbackCloseCount += 1;
          },
        };
      }
    }

    jest.resetModules();
    jest.doMock('expo-file-system', () => ({
      File: FallbackMockFile,
    }));

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const freshShareIntent = require('./shareIntent') as typeof import('./shareIntent');
      const result = await freshShareIntent.validateSharedImageFile(
        'file:///data/user/0/com.strugo.app/cache/fallback.png'
      );
      expect(result).toEqual({ valid: true });
      expect(fallbackOpenArgCounts).toEqual([0]);
      expect(fallbackCloseCount).toBe(1);
    } finally {
      jest.dontMock('expo-file-system');
      jest.resetModules();
    }
  });
});
