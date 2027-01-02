import { act, renderHook } from '@testing-library/react-native';

import {
  AUTH_STORAGE_TIMEOUT_MS,
  LOGOUT_CLEAR_STORAGE_WARNING_MESSAGE,
  SAVE_SESSION_ERROR_MESSAGE,
  useAuthSession,
} from './useAuthSession';
import { type AuthSession } from '../services/sessionStorage';

const FIXED_NOW_MS = Date.parse('2026-12-28T05:00:00Z');

const SESSION_A: AuthSession = {
  token: 'fake-session-token-a',
  expires_at: '2099-01-01T00:00:00Z',
};
const SESSION_B: AuthSession = {
  token: 'fake-session-token-b',
  expires_at: '2099-01-01T00:00:00Z',
};
const EXPIRED_SESSION: AuthSession = {
  token: 'fake-expired-session-token',
  expires_at: '2025-01-01T00:00:00Z',
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, reject, resolve };
}

describe('useAuthSession storage timeouts', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('times out startup restore and ignores a late session', async () => {
    jest.useFakeTimers();
    const storedSession = createDeferred<AuthSession | null>();
    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: null,
        loadStoredSession: () => storedSession.promise,
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current.status).toBe('hydrating');

    await act(async () => {
      await jest.advanceTimersByTimeAsync(AUTH_STORAGE_TIMEOUT_MS);
    });
    const stateAtTimeout = hook.result.current;

    await act(async () => {
      storedSession.resolve(SESSION_A);
      await storedSession.promise;
      await Promise.resolve();
    });

    expect(stateAtTimeout.status).toBe('signed_out');
    expect(hook.result.current.status).toBe('signed_out');
    expect(hook.result.current.session).toBeNull();
    await hook.unmount();
  });

  it('times out expired-session cleanup during startup hydration cleanly', async () => {
    jest.useFakeTimers();
    const hungClear = new Promise<boolean>(() => {});
    const clearStoredSession = jest.fn(() => hungClear);

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: null,
        loadStoredSession: jest.fn().mockResolvedValue(EXPIRED_SESSION),
        clearStoredSession,
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
    expect(hook.result.current.status).toBe('hydrating');

    await act(async () => {
      await jest.advanceTimersByTimeAsync(AUTH_STORAGE_TIMEOUT_MS);
    });

    expect(hook.result.current.status).toBe('signed_out');
    expect(hook.result.current.session).toBeNull();
    expect(hook.result.current.banner).toBeNull();
    await hook.unmount();
  });

  it('unblocks retryClearStoredSession when sign-out clearStoredSession hangs forever', async () => {
    jest.useFakeTimers();
    const hungClear = new Promise<boolean>(() => {});
    const clearStoredSession = jest
      .fn<Promise<boolean>, []>()
      .mockReturnValueOnce(hungClear)
      .mockResolvedValueOnce(true);

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: 'https://api.example.test',
        initialSession: SESSION_A,
        clearStoredSession,
        logoutApi: jest.fn().mockResolvedValue({ kind: 'logged_out' }),
        signOutGoogleAccount: jest.fn().mockResolvedValue(undefined),
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    let signOutPromise!: Promise<void>;
    await act(async () => {
      signOutPromise = hook.result.current.signOut();
      await Promise.resolve();
    });

    await act(async () => {
      await jest.advanceTimersByTimeAsync(AUTH_STORAGE_TIMEOUT_MS);
      await signOutPromise;
    });

    expect(hook.result.current.status).toBe('signed_out');
    expect(hook.result.current.isSigningOut).toBe(false);
    expect(hook.result.current.banner).toEqual({
      kind: 'clear_storage_failed',
      message: LOGOUT_CLEAR_STORAGE_WARNING_MESSAGE,
    });
    expect(clearStoredSession).toHaveBeenCalledTimes(1);

    // Without ever resolving the first hung clearStoredSession promise, retry must invoke it again.
    let retryPromise!: Promise<boolean>;
    await act(async () => {
      retryPromise = hook.result.current.retryClearStoredSession();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(clearStoredSession).toHaveBeenCalledTimes(2);

    let retryResult = false;
    await act(async () => {
      retryResult = await retryPromise;
    });

    expect(retryResult).toBe(true);
    expect(hook.result.current.isRetryingClearStorage).toBe(false);
    expect(hook.result.current.banner).toBeNull();
    await hook.unmount();
  });

  it('unblocks signInWithGoogle when sign-out clearStoredSession hangs forever', async () => {
    jest.useFakeTimers();
    const storedSession: { current: AuthSession | null } = {
      current: SESSION_A,
    };
    const hungClear = new Promise<boolean>(() => {});
    const clearStoredSession = jest.fn(() => hungClear);
    const saveStoredSession = jest.fn(async (nextSession: AuthSession) => {
      storedSession.current = nextSession;
    });

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: 'https://api.example.test',
        initialSession: SESSION_A,
        saveStoredSession,
        clearStoredSession,
        signInGoogleAccount: jest.fn().mockResolvedValue({
          kind: 'success',
          idToken: 'fake-google-token',
        }),
        loginApi: jest.fn().mockResolvedValue({
          kind: 'success',
          session: SESSION_B,
        }),
        logoutApi: jest.fn().mockResolvedValue({ kind: 'logged_out' }),
        signOutGoogleAccount: jest.fn().mockResolvedValue(undefined),
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    let signOutPromise!: Promise<void>;
    await act(async () => {
      signOutPromise = hook.result.current.signOut();
      await Promise.resolve();
    });

    await act(async () => {
      await jest.advanceTimersByTimeAsync(AUTH_STORAGE_TIMEOUT_MS);
      await signOutPromise;
    });

    expect(hook.result.current.status).toBe('signed_out');
    expect(hook.result.current.isSigningOut).toBe(false);
    expect(hook.result.current.banner?.kind).toBe('clear_storage_failed');

    // Without ever resolving the hung clearStoredSession promise, sign-in must save SESSION_B cleanly.
    let signInPromise!: Promise<void>;
    await act(async () => {
      signInPromise = hook.result.current.signInWithGoogle();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveStoredSession).toHaveBeenCalledWith(SESSION_B);

    await act(async () => {
      await signInPromise;
    });

    expect(hook.result.current.status).toBe('signed_in');
    expect(hook.result.current.session).toEqual(SESSION_B);
    expect(hook.result.current.banner).toBeNull();
    expect(hook.result.current.isSigningIn).toBe(false);
    expect(storedSession.current).toEqual(SESSION_B);
    await hook.unmount();
  });

  it('times out a hanging saveStoredSession during signInWithGoogle without deadlocking the next sign-in', async () => {
    jest.useFakeTimers();
    const firstSave = createDeferred<void>();
    const savedSessions: AuthSession[] = [];
    const saveStoredSession = jest
      .fn<Promise<void>, [AuthSession]>()
      .mockReturnValueOnce(firstSave.promise)
      .mockImplementationOnce(async (nextSession: AuthSession) => {
        savedSessions.push(nextSession);
      });
    const signInGoogleAccount = jest.fn().mockResolvedValue({
      kind: 'success',
      idToken: 'fake-google-token',
    });
    const loginApi = jest
      .fn()
      .mockResolvedValueOnce({ kind: 'success', session: SESSION_A })
      .mockResolvedValueOnce({ kind: 'success', session: SESSION_B });

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: 'https://api.example.test',
        initialSession: null,
        saveStoredSession,
        signInGoogleAccount,
        loginApi,
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    let firstSignInPromise!: Promise<void>;
    await act(async () => {
      firstSignInPromise = hook.result.current.signInWithGoogle();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveStoredSession).toHaveBeenCalledTimes(1);
    expect(saveStoredSession).toHaveBeenCalledWith(SESSION_A);
    expect(hook.result.current.isSigningIn).toBe(true);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(AUTH_STORAGE_TIMEOUT_MS);
    });

    expect(hook.result.current.isSigningIn).toBe(false);
    expect(hook.result.current.status).toBe('signed_out');
    expect(hook.result.current.session).toBeNull();
    expect(hook.result.current.banner).toEqual({
      kind: 'error',
      message: SAVE_SESSION_ERROR_MESSAGE,
    });

    await act(async () => {
      await firstSignInPromise;
    });

    // Without ever resolving the first hung saveStoredSession, a second sign-in must succeed.
    let secondSignInPromise!: Promise<void>;
    await act(async () => {
      secondSignInPromise = hook.result.current.signInWithGoogle();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveStoredSession).toHaveBeenCalledTimes(2);
    expect(saveStoredSession).toHaveBeenLastCalledWith(SESSION_B);

    await act(async () => {
      await secondSignInPromise;
    });

    expect(hook.result.current.status).toBe('signed_in');
    expect(hook.result.current.session).toEqual(SESSION_B);
    expect(hook.result.current.banner).toBeNull();
    expect(hook.result.current.isSigningIn).toBe(false);
    expect(savedSessions).toEqual([SESSION_B]);

    // Late rejection from the timed-out first save must not trigger an unhandled rejection.
    await act(async () => {
      firstSave.reject(new Error('late save failure'));
      await Promise.resolve();
    });

    expect(hook.result.current.status).toBe('signed_in');
    expect(hook.result.current.session).toEqual(SESSION_B);
    await hook.unmount();
  });

  it('keeps sign-out responsive when a timed-out clear rejects late', async () => {
    jest.useFakeTimers();
    const clearSession = createDeferred<boolean>();
    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: null,
        initialSession: SESSION_A,
        clearStoredSession: () => clearSession.promise,
        signOutGoogleAccount: jest.fn().mockResolvedValue(undefined),
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    let signOutPromise!: Promise<void>;
    await act(async () => {
      signOutPromise = hook.result.current.signOut();
      await Promise.resolve();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(AUTH_STORAGE_TIMEOUT_MS);
    });
    const stateAtTimeout = hook.result.current;

    await act(async () => {
      clearSession.reject(new Error('late storage failure'));
      await signOutPromise;
    });

    expect(stateAtTimeout.status).toBe('signed_out');
    expect(stateAtTimeout.isSigningOut).toBe(false);
    expect(stateAtTimeout.banner?.kind).toBe('clear_storage_failed');
    expect(hook.result.current.status).toBe('signed_out');
    expect(hook.result.current.isSigningOut).toBe(false);
    await hook.unmount();
  });

  it('clears storage timeout timers after fast resolution', async () => {
    jest.useFakeTimers();
    const setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = jest.spyOn(globalThis, 'clearTimeout');
    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: 'https://api.example.test',
        loadStoredSession: jest.fn().mockResolvedValue(SESSION_A),
        saveStoredSession: jest.fn().mockResolvedValue(undefined),
        clearStoredSession: jest.fn().mockResolvedValue(true),
        signInGoogleAccount: jest.fn().mockResolvedValue({
          kind: 'success',
          idToken: 'fake-google-token',
        }),
        loginApi: jest.fn().mockResolvedValue({
          kind: 'success',
          session: SESSION_B,
        }),
        logoutApi: jest.fn().mockResolvedValue({ kind: 'logged_out' }),
        signOutGoogleAccount: jest.fn().mockResolvedValue(undefined),
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.result.current.status).toBe('signed_in');

    await act(async () => {
      await hook.result.current.signOut();
    });
    expect(hook.result.current.status).toBe('signed_out');

    await act(async () => {
      await hook.result.current.signInWithGoogle();
    });
    expect(hook.result.current.status).toBe('signed_in');

    const storageTimeoutHandles = setTimeoutSpy.mock.calls.flatMap(
      ([, delay], index) =>
        delay === AUTH_STORAGE_TIMEOUT_MS
          ? [setTimeoutSpy.mock.results[index]?.value]
          : []
    );
    expect(storageTimeoutHandles).toHaveLength(3);
    for (const timeoutHandle of storageTimeoutHandles) {
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timeoutHandle);
    }
    await hook.unmount();
  });

  it('clears pending startup hydration timeout timer on unmount', async () => {
    jest.useFakeTimers();
    const setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = jest.spyOn(globalThis, 'clearTimeout');
    const storedSession = createDeferred<AuthSession | null>();

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: null,
        loadStoredSession: () => storedSession.promise,
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current.status).toBe('hydrating');

    const storageTimeoutHandles = setTimeoutSpy.mock.calls.flatMap(
      ([, delay], index) =>
        delay === AUTH_STORAGE_TIMEOUT_MS
          ? [setTimeoutSpy.mock.results[index]?.value]
          : []
    );
    expect(storageTimeoutHandles).toHaveLength(1);
    expect(clearTimeoutSpy).not.toHaveBeenCalledWith(storageTimeoutHandles[0]);

    await hook.unmount();

    expect(clearTimeoutSpy).toHaveBeenCalledWith(storageTimeoutHandles[0]);

    // Late rejection after unmount must not cause an unhandled rejection or act warning.
    await act(async () => {
      storedSession.reject(new Error('late load failure after unmount'));
      await Promise.resolve();
    });
  });

  it('clears pending expired-session cleanup timeout timer on unmount during hydration', async () => {
    jest.useFakeTimers();
    const setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = jest.spyOn(globalThis, 'clearTimeout');
    const clearSession = createDeferred<boolean>();

    const hook = await renderHook(() =>
      useAuthSession({
        apiUrl: null,
        loadStoredSession: jest.fn().mockResolvedValue(EXPIRED_SESSION),
        clearStoredSession: () => clearSession.promise,
        getNowMs: () => FIXED_NOW_MS,
      })
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.result.current.status).toBe('hydrating');

    const storageTimeoutHandles = setTimeoutSpy.mock.calls.flatMap(
      ([, delay], index) =>
        delay === AUTH_STORAGE_TIMEOUT_MS
          ? [setTimeoutSpy.mock.results[index]?.value]
          : []
    );
    expect(storageTimeoutHandles).toHaveLength(2);
    expect(clearTimeoutSpy).toHaveBeenCalledWith(storageTimeoutHandles[0]);
    expect(clearTimeoutSpy).not.toHaveBeenCalledWith(storageTimeoutHandles[1]);

    await hook.unmount();

    expect(clearTimeoutSpy).toHaveBeenCalledWith(storageTimeoutHandles[1]);

    await act(async () => {
      clearSession.reject(new Error('late expired clear failure after unmount'));
      await Promise.resolve();
    });
  });
});
