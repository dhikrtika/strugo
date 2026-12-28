import { render, screen } from '@testing-library/react-native';

import App from './App';

describe('App', () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

  afterEach(() => {
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
    }
  });

  it('menampilkan layar awal dan alamat server saat EXPO_PUBLIC_API_URL diatur', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8000/';

    await render(<App />);

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByText('Alamat server')).toBeTruthy();
    expect(screen.getByTestId('api-url-status')).toHaveTextContent(
      'http://10.0.2.2:8000'
    );
  });

  it('menampilkan pesan konfigurasi saat EXPO_PUBLIC_API_URL belum diatur', async () => {
    delete process.env.EXPO_PUBLIC_API_URL;

    await render(<App />);

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByText('Konfigurasi belum lengkap')).toBeTruthy();
    expect(screen.getByTestId('api-url-status')).toHaveTextContent(
      /EXPO_PUBLIC_API_URL belum diatur/
    );
  });
});
