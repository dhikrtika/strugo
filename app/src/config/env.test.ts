import {
  EnvConfigError,
  getEnv,
  parseApiUrl,
  parseGoogleWebClientId,
  resolveEnv,
} from './env';

describe('env config', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;
  const originalGoogleWebClientId =
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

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

  it('accepts http URLs and strips trailing slashes', () => {
    expect(parseApiUrl('http://localhost:8000/')).toBe('http://localhost:8000');
    expect(parseApiUrl('  http://10.0.2.2:8000///  ')).toBe(
      'http://10.0.2.2:8000'
    );
  });

  it('accepts https URLs with a base path', () => {
    expect(parseApiUrl('https://api.strugo.example/backend/')).toBe(
      'https://api.strugo.example/backend'
    );
  });

  it('throws EnvConfigError when EXPO_PUBLIC_API_URL is empty', () => {
    expect(() => parseApiUrl(undefined)).toThrow(EnvConfigError);
    expect(() => parseApiUrl('')).toThrow(EnvConfigError);
    expect(() => parseApiUrl('   ')).toThrow(EnvConfigError);
  });

  it('throws EnvConfigError for invalid URLs or unsupported protocols', () => {
    expect(() => parseApiUrl('not-a-url')).toThrow(EnvConfigError);
    expect(() => parseApiUrl('ftp://api.strugo.example')).toThrow(
      EnvConfigError
    );
  });

  it('reads EXPO_PUBLIC_API_URL from process.env', () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.strugo.example/';
    delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

    expect(getEnv()).toEqual({ apiUrl: 'https://api.strugo.example' });
  });

  it('reads optional EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID and trims surrounding whitespace', () => {
    expect(parseGoogleWebClientId(undefined)).toBeUndefined();
    expect(parseGoogleWebClientId('   ')).toBeUndefined();
    expect(
      parseGoogleWebClientId('  12345-sample.apps.googleusercontent.com  ')
    ).toBe('12345-sample.apps.googleusercontent.com');

    process.env.EXPO_PUBLIC_API_URL = 'https://api.strugo.example';
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID =
      '  12345-sample.apps.googleusercontent.com  ';

    expect(getEnv()).toEqual({
      apiUrl: 'https://api.strugo.example',
      googleWebClientId: '12345-sample.apps.googleusercontent.com',
    });
  });

  it('accepts http URLs in dev builds and rejects http URLs in release builds', () => {
    expect(parseApiUrl('http://10.0.2.2:8000', { allowHttp: true })).toBe(
      'http://10.0.2.2:8000'
    );
    expect(
      parseApiUrl('https://api.strugo.example/', { allowHttp: true })
    ).toBe('https://api.strugo.example');
    expect(
      parseApiUrl('https://api.strugo.example/', { allowHttp: false })
    ).toBe('https://api.strugo.example');

    expect(() =>
      parseApiUrl('http://10.0.2.2:8000', { allowHttp: false })
    ).toThrow(EnvConfigError);
    expect(() =>
      parseApiUrl('http://10.0.2.2:8000', { allowHttp: false })
    ).toThrow(/https:\/\//i);

    expect(() =>
      getEnv('http://10.0.2.2:8000', undefined, { allowHttp: false })
    ).toThrow(EnvConfigError);

    const releaseHttpResult = resolveEnv('http://10.0.2.2:8000', undefined, {
      allowHttp: false,
    });
    expect(releaseHttpResult.ok).toBe(false);
    if (!releaseHttpResult.ok) {
      expect(releaseHttpResult.error).toMatch(/https:\/\//i);
    }

    const releaseHttpsResult = resolveEnv(
      'https://api.strugo.example/',
      undefined,
      { allowHttp: false }
    );
    expect(releaseHttpsResult).toEqual({
      ok: true,
      env: { apiUrl: 'https://api.strugo.example' },
    });

    // Verify default behavior follows the global __DEV__ flag.
    const globalWithDev = globalThis as { __DEV__?: boolean };
    const previousDev = globalWithDev.__DEV__;
    try {
      globalWithDev.__DEV__ = true;
      expect(parseApiUrl('http://10.0.2.2:8000')).toBe('http://10.0.2.2:8000');

      globalWithDev.__DEV__ = false;
      expect(() => parseApiUrl('http://10.0.2.2:8000')).toThrow(EnvConfigError);
      expect(parseApiUrl('https://api.strugo.example')).toBe(
        'https://api.strugo.example'
      );
    } finally {
      globalWithDev.__DEV__ = previousDev;
    }
  });

  it('returns structured results via resolveEnv', () => {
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
