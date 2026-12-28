import { type ShareIntent } from 'expo-share-intent';

import { extractSharedImage } from './shareIntent';

describe('shareIntent helper', () => {
  it('mengambil URI gambar pertama dari share intent gambar Android', () => {
    const intent: ShareIntent = {
      type: 'media',
      text: null,
      webUrl: null,
      files: [
        {
          path: 'file:///data/user/0/com.strugo.app/cache/struk-contoh.jpg',
          mimeType: 'image/jpeg',
          fileName: 'struk-contoh.jpg',
          size: 120000,
          width: 1080,
          height: 1920,
          duration: null,
        },
      ],
    };

    expect(extractSharedImage(intent)).toEqual({
      uri: 'file:///data/user/0/com.strugo.app/cache/struk-contoh.jpg',
      mimeType: 'image/jpeg',
      fileName: 'struk-contoh.jpg',
    });
  });

  it('mengembalikan null untuk berkas non-gambar atau share teks', () => {
    const videoIntent: ShareIntent = {
      type: 'media',
      text: null,
      webUrl: null,
      files: [
        {
          path: 'file:///cache/klip.mp4',
          mimeType: 'video/mp4',
          fileName: 'klip.mp4',
          size: 500000,
          width: 1080,
          height: 1920,
          duration: 5000,
        },
      ],
    };

    const textIntent: ShareIntent = {
      type: 'text',
      text: 'Halo Strugo',
      webUrl: null,
      files: null,
    };

    expect(extractSharedImage(videoIntent)).toBeNull();
    expect(extractSharedImage(textIntent)).toBeNull();
    expect(extractSharedImage(null)).toBeNull();
  });
});
