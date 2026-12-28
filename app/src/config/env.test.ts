import {
  EnvConfigError,
  getEnv,
  parseApiUrl,
  resolveEnv,
} from './env';

describe('env config', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

  afterEach(() => {
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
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

    expect(getEnv()).toEqual({ apiUrl: 'https://api.strugo.example' });
  });

  it('mengembalikan hasil terstruktur lewat resolveEnv', () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8000';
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
