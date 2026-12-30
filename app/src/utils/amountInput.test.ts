import { formatAmountInput, parseAmountInput } from './amountInput';

describe('amountInput utilities', () => {
  describe('formatAmountInput', () => {
    it('formats plain integer digits and valid Indonesian thousands strings', () => {
      expect(formatAmountInput('')).toBe('');
      expect(formatAmountInput('0')).toBe('0');
      expect(formatAmountInput('000')).toBe('0');
      expect(formatAmountInput('025000')).toBe('25.000');
      expect(formatAmountInput('500')).toBe('500');
      expect(formatAmountInput('25000')).toBe('25.000');
      expect(formatAmountInput('25.000')).toBe('25.000');
      expect(formatAmountInput('1.250.000')).toBe('1.250.000');
      expect(formatAmountInput('1500000')).toBe('1.500.000');
      expect(formatAmountInput('1000000000')).toBe('1.000.000.000');
      expect(formatAmountInput('1000000001')).toBe('1.000.000.001');
    });

    it('re-formats smooth single-digit typing and genuine backspace edits on a previously valid amount', () => {
      expect(formatAmountInput('25.0000', '25.000')).toBe('250.000');
      expect(formatAmountInput('2.5000', '2.500')).toBe('25.000');
      expect(
        formatAmountInput('25.00', '25.000', { isBackspace: true })
      ).toBe('2.500');
      expect(
        formatAmountInput('2.50', '2.500', { isBackspace: true })
      ).toBe('250');
      expect(
        formatAmountInput('1.00', '1.000', { isBackspace: true })
      ).toBe('100');
      expect(formatAmountInput('215.000', '25.000')).toBe('215.000');
    });

    it('preserves invalid pasted or typed strings verbatim including pasting 25.00 over 25.000 without backspace', () => {
      expect(formatAmountInput('Rp25.000,00', '')).toBe('Rp25.000,00');
      expect(formatAmountInput('25.000,50', '')).toBe('25.000,50');
      expect(formatAmountInput('-5000', '')).toBe('-5000');
      expect(formatAmountInput('25.00', '')).toBe('25.00');
      expect(formatAmountInput('25.00', '25.000')).toBe('25.00');
      expect(
        formatAmountInput('25.00', '25.000', { isBackspace: false })
      ).toBe('25.00');
      expect(formatAmountInput('025.000', '')).toBe('025.000');
      expect(formatAmountInput('0.000', '')).toBe('0.000');
      expect(formatAmountInput('1,000', '')).toBe('1,000');
      expect(formatAmountInput('abc', '')).toBe('abc');
      expect(formatAmountInput('25.000.', '25.000')).toBe('25.000.');
      expect(formatAmountInput('25.000,', '25.000')).toBe('25.000,');
      expect(formatAmountInput('25.00', '1.000')).toBe('25.00');
    });
  });

  describe('parseAmountInput', () => {
    it('accepts valid integer Rupiah amounts from 1 to 1_000_000_000', () => {
      expect(parseAmountInput('1')).toEqual({ ok: true, amount: 1 });
      expect(parseAmountInput('500')).toEqual({ ok: true, amount: 500 });
      expect(parseAmountInput('25000')).toEqual({ ok: true, amount: 25000 });
      expect(parseAmountInput('25.000')).toEqual({ ok: true, amount: 25000 });
      expect(parseAmountInput('1.250.000')).toEqual({
        ok: true,
        amount: 1_250_000,
      });
      expect(parseAmountInput('1.000.000.000')).toEqual({
        ok: true,
        amount: 1_000_000_000,
      });
    });

    it('rejects empty, zero, negative, decimals, currency/commas, malformed dots, non-numeric, and over-max values', () => {
      expect(parseAmountInput('')).toEqual({
        ok: false,
        error: 'Nominal wajib diisi.',
      });
      expect(parseAmountInput('   ')).toEqual({
        ok: false,
        error: 'Nominal wajib diisi.',
      });
      expect(parseAmountInput('0')).toEqual({
        ok: false,
        error: 'Nominal harus lebih dari Rp0.',
      });
      expect(parseAmountInput('-5000')).toEqual({
        ok: false,
        error: 'Nominal harus lebih dari Rp0.',
      });
      expect(parseAmountInput('Rp25.000,00')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('25.000,50')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('25.00')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('025.000')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('0.000')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('25000.5')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('1,000')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('abc')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('1.000.000.001')).toEqual({
        ok: false,
        error: 'Nominal maksimal Rp1.000.000.000.',
      });
      expect(parseAmountInput('99999999999999999999')).toEqual({
        ok: false,
        error: 'Nominal maksimal Rp1.000.000.000.',
      });
    });
  });
});
