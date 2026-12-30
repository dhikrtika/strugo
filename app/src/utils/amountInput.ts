import { MAX_EXPENSE_AMOUNT, MIN_EXPENSE_AMOUNT } from '../services/strukApi';

const MAX_SAFE_DIGITS = 15;
const PLAIN_DIGITS_PATTERN = /^\d+$/;
const GROUPED_THOUSANDS_PATTERN = /^[1-9]\d{0,2}(?:\.\d{3})+$/;
const DIGITS_AND_DOTS_PATTERN = /^[0-9.]+$/;
const SINGLE_DIGIT_PATTERN = /^\d$/;

export type AmountParseResult =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly error: string };

export interface FormatAmountInputOptions {
  readonly isBackspace?: boolean;
}

function isValidFormattedAmount(value: string): boolean {
  return (
    PLAIN_DIGITS_PATTERN.test(value) || GROUPED_THOUSANDS_PATTERN.test(value)
  );
}

function formatNormalizedDigits(digits: string): string {
  const normalizedDigits = digits.replace(/^0+(?=\d)/, '');
  return normalizedDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Detects whether `next` is a single-character keyboard edit (deleting one
 * character or inserting one digit) of a previously valid formatted amount.
 * This preserves smooth typing/backspace on formatted strings like "25.000" ->
 * "25.00" -> "2.500" without silently altering invalid pasted text.
 */
function isSingleValidKeyboardEdit(
  prev: string,
  next: string,
  isBackspace: boolean
): boolean {
  if (
    prev.length === 0 ||
    !isValidFormattedAmount(prev) ||
    !DIGITS_AND_DOTS_PATTERN.test(next)
  ) {
    return false;
  }

  if (next.length === prev.length - 1) {
    if (!isBackspace) {
      return false;
    }
    let diffIndex = 0;
    while (diffIndex < next.length && prev[diffIndex] === next[diffIndex]) {
      diffIndex += 1;
    }
    return prev.slice(diffIndex + 1) === next.slice(diffIndex);
  }

  if (next.length === prev.length + 1) {
    let diffIndex = 0;
    while (diffIndex < prev.length && prev[diffIndex] === next[diffIndex]) {
      diffIndex += 1;
    }
    return (
      SINGLE_DIGIT_PATTERN.test(next[diffIndex]) &&
      prev.slice(diffIndex) === next.slice(diffIndex + 1)
    );
  }

  return false;
}

/**
 * Formats valid integer Rupiah input with Indonesian dot thousands separators
 * while preserving invalid pasted/typed text verbatim so validation rejects it
 * instead of silently stripping characters into a different amount.
 */
export function formatAmountInput(
  raw: string,
  previousFormatted?: string,
  options?: FormatAmountInputOptions
): string {
  if (raw.length === 0) {
    return '';
  }

  if (PLAIN_DIGITS_PATTERN.test(raw)) {
    return formatNormalizedDigits(raw);
  }

  if (GROUPED_THOUSANDS_PATTERN.test(raw)) {
    return formatNormalizedDigits(raw.replace(/\./g, ''));
  }

  if (
    previousFormatted !== undefined &&
    isSingleValidKeyboardEdit(
      previousFormatted,
      raw,
      Boolean(options?.isBackspace)
    )
  ) {
    const digitsOnly = raw.replace(/\./g, '');
    return digitsOnly.length === 0 ? '' : formatNormalizedDigits(digitsOnly);
  }

  return raw;
}

/**
 * Strictly validates and parses a manual amount string into an integer Rupiah
 * value in [1, 1_000_000_000], returning an Indonesian inline error otherwise.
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
  if (normalizedDigits.length > MAX_SAFE_DIGITS) {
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
