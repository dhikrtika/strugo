import { MAX_EXPENSE_AMOUNT, MIN_EXPENSE_AMOUNT } from '../services/strukApi';

const MAX_INPUT_DIGITS = 15;
const PLAIN_DIGITS_PATTERN = /^\d+$/;
const GROUPED_THOUSANDS_PATTERN = /^\d{1,3}(?:\.\d{3})+$/;

export type AmountParseResult =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly error: string };

/**
 * Formats user-entered Rupiah input as digits only with Indonesian dot
 * thousands separators (e.g. "25000" -> "25.000").
 */
export function formatAmountInput(raw: string): string {
  const digitsOnly = raw.replace(/\D/g, '');
  if (digitsOnly.length === 0) {
    return '';
  }

  const normalizedDigits = digitsOnly
    .replace(/^0+(?=\d)/, '')
    .slice(0, MAX_INPUT_DIGITS);

  return normalizedDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Strictly parses a manual amount string into an integer Rupiah value in
 * [1, 1_000_000_000], returning an Indonesian inline validation error otherwise.
 */
export function parseAmountInput(raw: string): AmountParseResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      error: 'Nominal wajib diisi.',
    };
  }

  if (trimmed.startsWith('-')) {
    return {
      ok: false,
      error: 'Nominal harus lebih dari Rp0.',
    };
  }

  if (
    !PLAIN_DIGITS_PATTERN.test(trimmed) &&
    !GROUPED_THOUSANDS_PATTERN.test(trimmed)
  ) {
    return {
      ok: false,
      error: 'Nominal harus berupa angka bulat tanpa desimal.',
    };
  }

  const normalizedDigits = trimmed.replace(/\./g, '').replace(/^0+(?=\d)/, '');
  if (normalizedDigits.length > MAX_INPUT_DIGITS) {
    return {
      ok: false,
      error: 'Nominal maksimal Rp1.000.000.000.',
    };
  }

  const parsed = Number(normalizedDigits);
  if (!Number.isSafeInteger(parsed) || parsed < MIN_EXPENSE_AMOUNT) {
    return {
      ok: false,
      error: 'Nominal harus lebih dari Rp0.',
    };
  }

  if (parsed > MAX_EXPENSE_AMOUNT) {
    return {
      ok: false,
      error: 'Nominal maksimal Rp1.000.000.000.',
    };
  }

  return {
    ok: true,
    amount: parsed,
  };
}
