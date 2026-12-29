export interface AppEnv {
  readonly apiUrl: string;
  readonly googleWebClientId?: string;
}

export type EnvResult =
  | { readonly ok: true; readonly env: AppEnv }
  | { readonly ok: false; readonly error: string };

export class EnvConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvConfigError';
  }
}

export interface ParseApiUrlOptions {
  readonly allowHttp?: boolean;
}

function isDevBuild(): boolean {
  return typeof __DEV__ === 'boolean' ? __DEV__ : false;
}

export function parseApiUrl(
  rawUrl: string | undefined,
  options: ParseApiUrlOptions = {}
): string {
  const allowHttp = options.allowHttp ?? isDevBuild();
  const trimmed = rawUrl?.trim() ?? '';
  if (!trimmed) {
    throw new EnvConfigError(
      'EXPO_PUBLIC_API_URL belum diatur. Salin app/.env.example menjadi app/.env dan isi alamat server.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new EnvConfigError(
      `EXPO_PUBLIC_API_URL tidak valid: "${trimmed}". Gunakan URL http:// atau https:// yang lengkap.`
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new EnvConfigError(
      `EXPO_PUBLIC_API_URL harus memakai protokol http:// atau https:// (diterima: "${parsed.protocol}").`
    );
  }

  if (parsed.protocol === 'http:' && !allowHttp) {
    throw new EnvConfigError(
      'EXPO_PUBLIC_API_URL wajib memakai https:// pada build rilis.'
    );
  }

  if (!parsed.hostname) {
    throw new EnvConfigError(
      `EXPO_PUBLIC_API_URL harus memiliki nama host yang valid: "${trimmed}".`
    );
  }

  return trimmed.replace(/\/+$/, '');
}

export function parseGoogleWebClientId(
  rawClientId: string | undefined
): string | undefined {
  const trimmed = rawClientId?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getEnv(
  rawApiUrl: string | undefined = process.env.EXPO_PUBLIC_API_URL,
  rawGoogleWebClientId:
    | string
    | undefined = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  options?: ParseApiUrlOptions
): AppEnv {
  const apiUrl = parseApiUrl(rawApiUrl, options);
  const googleWebClientId = parseGoogleWebClientId(rawGoogleWebClientId);

  return {
    apiUrl,
    ...(googleWebClientId ? { googleWebClientId } : {}),
  };
}

export function resolveEnv(
  rawApiUrl: string | undefined = process.env.EXPO_PUBLIC_API_URL,
  rawGoogleWebClientId:
    | string
    | undefined = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  options?: ParseApiUrlOptions
): EnvResult {
  try {
    return {
      ok: true,
      env: getEnv(rawApiUrl, rawGoogleWebClientId, options),
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'Konfigurasi EXPO_PUBLIC_API_URL tidak valid.',
    };
  }
}
