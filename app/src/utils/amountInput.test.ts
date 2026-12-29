import { formatAmountInput, parseAmountInput } from './amountInput';

describe('amountInput utilities', () => {
  describe('formatAmountInput', () => {
    it('strips non-digits and adds Indonesian dot thousands separators', () => {
      expect(formatAmountInput('')).toBe('');
      expect(formatAmountInput('Rp ')).toBe('');
      expect(formatAmountInput('0')).toBe('0');
      expect(formatAmountInput('000')).toBe('0');
      expect(formatAmountInput('025000')).toBe('25.000');
      expect(formatAmountInput('25000')).toBe('25.000');
      expect(formatAmountInput('25.000')).toBe('25.000');
      expect(formatAmountInput('1500000')).toBe('1.500.000');
      expect(formatAmountInput('1000000000')).toBe('1.000.000.000');
      expect(formatAmountInput('1000000001')).toBe('1.000.000.001');
    });
  });

  describe('parseAmountInput', () => {
    it('accepts valid integer Rupiah amounts from 1 to 1_000_000_000', () => {
      expect(parseAmountInput('1')).toEqual({ ok: true, amount: 1 });
      expect(parseAmountInput('25000')).toEqual({ ok: true, amount: 25000 });
      expect(parseAmountInput('25.000')).toEqual({ ok: true, amount: 25000 });
      expect(parseAmountInput('1.000.000.000')).toEqual({
        ok: true,
        amount: 1_000_000_000,
      });
    });

    it('rejects empty, zero, negative, non-integer, and over-max values with Indonesian errors', () => {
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
      expect(parseAmountInput('25000.5')).toEqual({
        ok: false,
        error: 'Nominal harus berupa angka bulat tanpa desimal.',
      });
      expect(parseAmountInput('25,000')).toEqual({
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
