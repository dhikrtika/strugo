import { render, screen, waitFor } from '@testing-library/react-native';

import App, { StrugoApp } from './App';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}));

describe('App', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

  afterEach(() => {
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    }
  });

  it('renders the login screen when no session is stored and EXPO_PUBLIC_API_URL is configured', async () => {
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

  it('menampilkan layar awal dan alamat server saat sesi aktif dan EXPO_PUBLIC_API_URL diatur', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8000/';

    await render(<StrugoApp authToken="contoh-token-sesi-acak" />);

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByText('Alamat server')).toBeTruthy();
    expect(screen.getByTestId('api-url-status')).toHaveTextContent(
      'http://10.0.2.2:8000'
    );
  });

  it('renders the missing configuration message when EXPO_PUBLIC_API_URL is unset', async () => {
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
