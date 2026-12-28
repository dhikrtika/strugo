import {
  EnvConfigError,
  getEnv,
  parseApiUrl,
  parseGoogleWebClientId,
  resolveEnv,
} from './env';

describe('env config', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;
  const originalGoogleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

  afterEach(() => {
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    }

    if (originalGoogleWebClientId === undefined) {
      delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    } else {
      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = originalGoogleWebClientId;
    }
  });

  it('menerima URL http dan menghapus garis miring di akhir', () => {
    expect(parseApiUrl('http://localhost:8000/')).toBe('http://localhost:8000');
    expect(parseApiUrl('  http://10.0.2.2:8000///  ')).toBe(
      'http://10.0.2.2:8000'
    );
  });

  it('menerima URL https dengan path dasar', () => {
    expect(parseApiUrl('https://api.strugo.example/backend/')).toBe(
      'https://api.strugo.example/backend'
    );
  });

  it('melempar EnvConfigError saat EXPO_PUBLIC_API_URL kosong', () => {
    expect(() => parseApiUrl(undefined)).toThrow(EnvConfigError);
    expect(() => parseApiUrl('')).toThrow(EnvConfigError);
    expect(() => parseApiUrl('   ')).toThrow(EnvConfigError);
  });

  it('melempar EnvConfigError untuk URL atau protokol yang tidak valid', () => {
    expect(() => parseApiUrl('bukan-url')).toThrow(EnvConfigError);
    expect(() => parseApiUrl('ftp://api.strugo.example')).toThrow(
      EnvConfigError
    );
  });

  it('membaca EXPO_PUBLIC_API_URL dari process.env', () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.strugo.example/';
    delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

    expect(getEnv()).toEqual({ apiUrl: 'https://api.strugo.example' });
  });

  it('membaca EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID opsional dan menghapus spasi di tepi', () => {
    expect(parseGoogleWebClientId(undefined)).toBeUndefined();
    expect(parseGoogleWebClientId('   ')).toBeUndefined();
    expect(
      parseGoogleWebClientId('  12345-contoh.apps.googleusercontent.com  ')
    ).toBe('12345-contoh.apps.googleusercontent.com');

    process.env.EXPO_PUBLIC_API_URL = 'https://api.strugo.example';
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID =
      '  12345-contoh.apps.googleusercontent.com  ';

    expect(getEnv()).toEqual({
      apiUrl: 'https://api.strugo.example',
      googleWebClientId: '12345-contoh.apps.googleusercontent.com',
    });
  });

  it('mengembalikan hasil terstruktur lewat resolveEnv', () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8000';
    delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    expect(resolveEnv()).toEqual({
      ok: true,
      env: { apiUrl: 'http://localhost:8000' },
    });

    delete process.env.EXPO_PUBLIC_API_URL;
    const missing = resolveEnv();
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toContain('EXPO_PUBLIC_API_URL');
    }
  });
});
