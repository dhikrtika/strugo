import {
  signInWithGoogleAccount,
  signOutGoogleAccount,
  type GoogleSigninModuleLike,
} from './googleAuth';

const FAKE_WEB_CLIENT_ID = '1234567890-sample.apps.googleusercontent.com';
const FAKE_ID_TOKEN = 'sample-google-id-token';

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

  it('returns idToken on successful Google Sign-In without logging anything', async () => {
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

  it('returns cancelled when the user cancels the Google Sign-In sheet', async () => {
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

  it('returns cancelled when the SDK throws SIGN_IN_CANCELLED', async () => {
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

  it('returns unavailable when EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is missing', async () => {
    const mod = createMockGoogleModule();

    const result = await signInWithGoogleAccount({
      webClientId: undefined,
      googleModule: mod,
    });

    expect(result.kind).toBe('unavailable');
    if (result.kind === 'unavailable') {
      expect(result.reason).toBe('missing_client_id');
      expect(result.message).toContain('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID');
    }
    expect(mod.GoogleSignin?.signIn).not.toHaveBeenCalled();
  });

  it('returns unavailable when the native module is absent at runtime', async () => {
    const result = await signInWithGoogleAccount({
      webClientId: FAKE_WEB_CLIENT_ID,
      googleModule: null,
    });

    expect(result.kind).toBe('unavailable');
    if (result.kind === 'unavailable') {
      expect(result.reason).toBe('unsupported_runtime');
    }
  });

  it('returns a safe generic error without leaking raw SDK details', async () => {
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
      expect(result.message).not.toContain('secret-token');
      expect(result.message).toMatch(/Gagal masuk dengan Google/i);
    }
  });

  it('calls configure() before signOut() on a fresh module where signIn() was never called', async () => {
    const configureMock = jest.fn();
    const signOutMock = jest.fn().mockResolvedValue(null);
    const mod = createMockGoogleModule({
      configure: configureMock,
      signOut: signOutMock,
    });

    await signOutGoogleAccount({
      webClientId: FAKE_WEB_CLIENT_ID,
      googleModule: mod,
    });

    expect(mod.GoogleSignin?.signIn).not.toHaveBeenCalled();
    expect(configureMock).toHaveBeenCalledTimes(1);
    expect(configureMock).toHaveBeenCalledWith({
      webClientId: FAKE_WEB_CLIENT_ID,
    });
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(configureMock.mock.invocationCallOrder[0]).toBeLessThan(
      signOutMock.mock.invocationCallOrder[0]
    );
  });

  it('still calls configure({}) before signOut() when webClientId is omitted', async () => {
    const configureMock = jest.fn();
    const signOutMock = jest.fn().mockResolvedValue(null);
    const mod = createMockGoogleModule({
      configure: configureMock,
      signOut: signOutMock,
    });

    await signOutGoogleAccount({
      googleModule: mod,
    });

    expect(configureMock).toHaveBeenCalledWith({});
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(configureMock.mock.invocationCallOrder[0]).toBeLessThan(
      signOutMock.mock.invocationCallOrder[0]
    );
  });

  it('keeps signOutGoogleAccount best-effort and never throws on SDK errors', async () => {
    const mod = createMockGoogleModule({
      signOut: jest.fn().mockRejectedValue(new Error('SDK signOut failed')),
    });

    await expect(
      signOutGoogleAccount({
        webClientId: FAKE_WEB_CLIENT_ID,
        googleModule: mod,
      })
    ).resolves.toBeUndefined();
    expect(mod.GoogleSignin?.configure).toHaveBeenCalledWith({
      webClientId: FAKE_WEB_CLIENT_ID,
    });
    expect(mod.GoogleSignin?.signOut).toHaveBeenCalledTimes(1);
  });
});
