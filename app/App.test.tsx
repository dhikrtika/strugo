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

  it('renders the home screen and server URL when EXPO_PUBLIC_API_URL is configured', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:8000/';

    await render(<App />);

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByText('Alamat server')).toBeTruthy();
    expect(screen.getByTestId('api-url-status')).toHaveTextContent(
      'http://10.0.2.2:8000'
    );
  });

  it('renders the missing configuration message when EXPO_PUBLIC_API_URL is unset', async () => {
    delete process.env.EXPO_PUBLIC_API_URL;

    await render(<App />);

    expect(screen.getByText('Strugo')).toBeTruthy();
    expect(screen.getByText('Konfigurasi belum lengkap')).toBeTruthy();
    expect(screen.getByTestId('api-url-status')).toHaveTextContent(
      /EXPO_PUBLIC_API_URL belum diatur/
    );
  });
});
