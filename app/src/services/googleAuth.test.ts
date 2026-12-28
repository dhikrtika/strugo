import {
  signInWithGoogleAccount,
  signOutGoogleAccount,
  type GoogleSigninModuleLike,
} from './googleAuth';

const FAKE_WEB_CLIENT_ID = '1234567890-contoh.apps.googleusercontent.com';
const FAKE_ID_TOKEN = 'contoh-token-id-google';

function createMockGoogleModule(
  overrides: Partial<NonNullable<GoogleSigninModuleLike['GoogleSignin']>> = {}
): GoogleSigninModuleLike {
  return {
    GoogleSignin: {
      configure: jest.fn(),
      hasPlayServices: jest.fn().mockResolvedValue(true),
      signIn: jest.fn().mockResolvedValue({
        type: 'success',
        data: { idToken: FAKE_ID_TOKEN },
      }),
      signOut: jest.fn().mockResolvedValue(null),
      ...overrides,
    },
    statusCodes: {
      SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
      IN_PROGRESS: 'IN_PROGRESS',
      PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
    },
  };
}

describe('googleAuth', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('mengembalikan idToken saat login Google berhasil tanpa mencatat log', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const mod = createMockGoogleModule();

    const result = await signInWithGoogleAccount({
      webClientId: FAKE_WEB_CLIENT_ID,
      googleModule: mod,
    });

    expect(result).toEqual({
      kind: 'success',
      idToken: FAKE_ID_TOKEN,
    });
    expect(mod.GoogleSignin?.configure).toHaveBeenCalledWith({
      webClientId: FAKE_WEB_CLIENT_ID,
    });
    expect(mod.GoogleSignin?.hasPlayServices).toHaveBeenCalledWith({
      showPlayServicesUpdateDialog: true,
    });

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('mengembalikan cancelled saat pengguna membatalkan lembar Google Sign-In', async () => {
    const mod = createMockGoogleModule({
      signIn: jest.fn().mockResolvedValue({
        type: 'cancelled',
        data: null,
      }),
    });

    const result = await signInWithGoogleAccount({
      webClientId: FAKE_WEB_CLIENT_ID,
      googleModule: mod,
    });

    expect(result).toEqual({ kind: 'cancelled' });
  });

  it('mengembalikan cancelled saat SDK melempar kode SIGN_IN_CANCELLED', async () => {
    const cancelError = Object.assign(new Error('Cancelled'), {
      code: 'SIGN_IN_CANCELLED',
    });
    const mod = createMockGoogleModule({
      signIn: jest.fn().mockRejectedValue(cancelError),
    });

    const result = await signInWithGoogleAccount({
      webClientId: FAKE_WEB_CLIENT_ID,
      googleModule: mod,
    });

    expect(result).toEqual({ kind: 'cancelled' });
  });

  it('mengembalikan unavailable saat EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID belum diatur', async () => {
    const mod = createMockGoogleModule();

    const result = await signInWithGoogleAccount({
      webClientId: undefined,
      googleModule: mod,
    });

    expect(result.kind).toBe('unavailable');
    if (result.kind === 'unavailable') {
      expect(result.reason).toBe('missing_client_id');
      expect(result.pesan).toContain('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID');
    }
    expect(mod.GoogleSignin?.signIn).not.toHaveBeenCalled();
  });

  it('mengembalikan unavailable saat modul native tidak tersedia di runtime', async () => {
    const result = await signInWithGoogleAccount({
      webClientId: FAKE_WEB_CLIENT_ID,
      googleModule: null,
    });

    expect(result.kind).toBe('unavailable');
    if (result.kind === 'unavailable') {
      expect(result.reason).toBe('unsupported_runtime');
    }
  });

  it('mengembalikan error yang aman tanpa membocorkan detail saat SDK gagal', async () => {
    const mod = createMockGoogleModule({
      signIn: jest
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('DEVELOPER_ERROR secret-token'), {
            code: '10',
          })
        ),
    });

    const result = await signInWithGoogleAccount({
      webClientId: FAKE_WEB_CLIENT_ID,
      googleModule: mod,
    });

    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.pesan).not.toContain('secret-token');
      expect(result.pesan).toMatch(/Gagal masuk dengan Google/i);
    }
  });

  it('signOutGoogleAccount bersifat best-effort dan tidak melempar error', async () => {
    const mod = createMockGoogleModule({
      signOut: jest.fn().mockRejectedValue(new Error('SDK signOut failed')),
    });

    await expect(signOutGoogleAccount(mod)).resolves.toBeUndefined();
    expect(mod.GoogleSignin?.signOut).toHaveBeenCalledTimes(1);
  });
});
