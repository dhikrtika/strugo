import { render, screen, waitFor } from '@testing-library/react-native';

import App, { StrugoApp } from './App';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-crypto', () => {
  const actual =
    jest.requireActual<typeof import('expo-crypto')>('expo-crypto');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodeCrypto = require('crypto') as {
    readonly createHash: (algorithm: string) => {
      readonly update: (value: string) => {
        readonly digest: (encoding: 'hex') => string;
      };
    };
  };
  return {
    ...actual,
    digestStringAsync: jest.fn(async (_algorithm: string, data: string) =>
      nodeCrypto.createHash('sha256').update(data).digest('hex')
    ),
  };
});

describe('App', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

  afterEach(() => {
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    }
  });

  it('shows LoginScreen when no stored session exists and EXPO_PUBLIC_API_URL is configured', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8000/';

    await render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByTestId('google-sign-in-button')).toHaveTextContent(
      'Masuk dengan Google'
    );
  });

  it('shows HomeScreen and server URL when an active session is present', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8000/';

    await render(<StrugoApp authToken="sample-session-token" />);

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByText('Alamat server')).toBeTruthy();
    expect(screen.getByTestId('api-url-status')).toHaveTextContent(
      'http://10.0.2.2:8000'
    );
  });

  it('shows configuration error when EXPO_PUBLIC_API_URL is not configured', async () => {
    delete process.env.EXPO_PUBLIC_API_URL;

    await render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('login-screen')).toBeTruthy();
    });

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByText('Konfigurasi belum lengkap')).toBeTruthy();
    expect(screen.getByTestId('api-url-status')).toHaveTextContent(
      /EXPO_PUBLIC_API_URL belum diatur/
    );
  });
});
