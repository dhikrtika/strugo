import { type ShareIntent } from 'expo-share-intent';

import {
  extractAllSharedFileUris,
  extractSharedImage,
  getShareIntentFingerprint,
} from './shareIntent';

describe('shareIntent helpers', () => {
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
});
