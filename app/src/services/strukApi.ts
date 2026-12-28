export type PengeluaranSumber = 'struk' | 'manual';

export interface Pengeluaran {
  readonly id: string;
  readonly nominal: number;
  readonly merchant: string | null;
  readonly tanggal: string;
  readonly sumber: PengeluaranSumber;
  readonly dibuat_pada: string;
}

export interface SubmitStrukPayload {
  readonly id_permintaan: string;
  readonly teks: string;
  readonly tanggal_hari_ini: string;
  readonly simpan_walau_mirip: boolean;
}

export interface ApiErrorDetail {
  readonly kode: string;
  readonly pesan: string;
  readonly isian?: Readonly<Record<string, string>>;
}

export type SubmitStrukResult =
  | {
      readonly kind: 'saved';
      readonly pengeluaran: Pengeluaran;
    }
  | {
      readonly kind: 'duplicate';
      readonly pesan: string;
      readonly pengeluaran: Pengeluaran;
    }
  | {
      readonly kind: 'manual_fallback';
      readonly kode: 'nominal_tidak_terbaca' | 'isian_tidak_valid';
      readonly pesan: string;
    }
  | {
      readonly kind: 'session_expired';
      readonly pesan: string;
    }
  | {
      readonly kind: 'network_error';
      readonly pesan: string;
    }
  | {
      readonly kind: 'server_error';
      readonly status: number;
      readonly kode?: string;
      readonly pesan: string;
    };

export type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface SubmitStrukOptions {
  readonly apiUrl: string;
  readonly authToken: string;
  readonly payload: SubmitStrukPayload;
  readonly fetchImpl?: FetchLike;
}

const DEFAULT_NETWORK_ERROR_MESSAGE =
  'Tidak ada koneksi internet atau server tidak terjangkau. Coba lagi nanti.';
const DEFAULT_SERVER_ERROR_MESSAGE =
  'Terjadi kesalahan saat mengirim struk. Coba lagi beberapa saat.';
const DEFAULT_DUPLICATE_MESSAGE =
  'Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?';
const DEFAULT_MANUAL_FALLBACK_MESSAGE =
  'Nominal tidak terbaca. Isi sendiri, ya.';
const DEFAULT_SESSION_EXPIRED_MESSAGE =
  'Sesi login berakhir. Silakan masuk kembali.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePengeluaran(value: unknown): Pengeluaran | null {
  if (!isRecord(value)) {
    return null;
  }

  const { id, nominal, merchant, tanggal, sumber, dibuat_pada } = value;
  const validSumber = sumber === 'struk' || sumber === 'manual';
  const validMerchant = merchant === null || typeof merchant === 'string';

  if (
    typeof id !== 'string' ||
    typeof nominal !== 'number' ||
    !Number.isInteger(nominal) ||
    !validMerchant ||
    typeof tanggal !== 'string' ||
    !validSumber ||
    typeof dibuat_pada !== 'string'
  ) {
    return null;
  }

  return {
    id,
    nominal,
    merchant,
    tanggal,
    sumber,
    dibuat_pada,
  };
}

function parseApiError(value: unknown): ApiErrorDetail | null {
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }

  const { kode, pesan, isian } = value.error;
  if (typeof kode !== 'string' || typeof pesan !== 'string') {
    return null;
  }

  let parsedIsian: Record<string, string> | undefined;
  if (isRecord(isian)) {
    parsedIsian = {};
    for (const [key, fieldMsg] of Object.entries(isian)) {
      if (typeof fieldMsg === 'string') {
        parsedIsian[key] = fieldMsg;
      }
    }
  }

  return {
    kode,
    pesan,
    ...(parsedIsian ? { isian: parsedIsian } : {}),
  };
}

async function readJsonSafely(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Sends extracted receipt plain text to POST /v1/struk.
 * Never logs raw receipt text or auth tokens, and never transmits image URIs.
 */
export async function submitStrukText({
  apiUrl,
  authToken,
  payload,
  fetchImpl = fetch,
}: SubmitStrukOptions): Promise<SubmitStrukResult> {
  const baseUrl = apiUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/v1/struk`;

  const requestBody: SubmitStrukPayload = {
    id_permintaan: payload.id_permintaan,
    teks: payload.teks,
    tanggal_hari_ini: payload.tanggal_hari_ini,
    simpan_walau_mirip: payload.simpan_walau_mirip,
  };

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(requestBody),
    });
  } catch {
    return {
      kind: 'network_error',
      pesan: DEFAULT_NETWORK_ERROR_MESSAGE,
    };
  }

  const body = await readJsonSafely(response);

  if (response.status === 201) {
    const pengeluaran = parsePengeluaran(body);
    if (pengeluaran) {
      return {
        kind: 'saved',
        pengeluaran,
      };
    }

    return {
      kind: 'server_error',
      status: response.status,
      pesan: DEFAULT_SERVER_ERROR_MESSAGE,
    };
  }

  const apiError = parseApiError(body);

  if (response.status === 401) {
    return {
      kind: 'session_expired',
      pesan: apiError?.pesan || DEFAULT_SESSION_EXPIRED_MESSAGE,
    };
  }

  if (response.status === 409 && apiError?.kode === 'mungkin_dobel') {
    const existingPengeluaran = isRecord(body)
      ? parsePengeluaran(body.pengeluaran)
      : null;
    if (existingPengeluaran) {
      return {
        kind: 'duplicate',
        pesan: apiError.pesan || DEFAULT_DUPLICATE_MESSAGE,
        pengeluaran: existingPengeluaran,
      };
    }
  }

  if (response.status === 422 && apiError) {
    if (apiError.kode === 'nominal_tidak_terbaca') {
      return {
        kind: 'manual_fallback',
        kode: 'nominal_tidak_terbaca',
        pesan: apiError.pesan || DEFAULT_MANUAL_FALLBACK_MESSAGE,
      };
    }

    if (apiError.kode === 'isian_tidak_valid' && apiError.isian?.teks) {
      return {
        kind: 'manual_fallback',
        kode: 'isian_tidak_valid',
        pesan: apiError.isian.teks || apiError.pesan || DEFAULT_MANUAL_FALLBACK_MESSAGE,
      };
    }
  }

  return {
    kind: 'server_error',
    status: response.status,
    ...(apiError ? { kode: apiError.kode } : {}),
    pesan: apiError?.pesan || DEFAULT_SERVER_ERROR_MESSAGE,
  };
}
