import {
  formatIndonesianDate,
  formatLocalDate,
  formatRupiah,
  isValidCalendarDate,
  isValidStrictIsoTimestamp,
  isValidStrictUtcIsoTimestamp,
  parseStrictIsoTimestampMs,
  shiftCalendarDate,
} from './date';

describe('date and Rupiah utilities', () => {
  describe('formatLocalDate', () => {
    it('formats local date with zero-padded two-digit month and day', () => {
      const localDate = new Date(2026, 0, 5, 14, 30, 0);
      expect(formatLocalDate(localDate)).toBe('2026-01-05');
    });

    it('uses local calendar components rather than UTC across day boundaries', () => {
      const earlyMorningLocal = new Date(2026, 11, 28, 0, 15, 0);
      expect(formatLocalDate(earlyMorningLocal)).toBe('2026-12-28');

      const lateNightLocal = new Date(2026, 11, 28, 23, 45, 0);
      expect(formatLocalDate(lateNightLocal)).toBe('2026-12-28');
    });

    it('preserves local phone date even when UTC date is on the previous day', () => {
      // Simulates a WIB (UTC+7) phone: 2026-12-28 00:30 WIB is 2026-12-27 17:30 UTC.
      const simulatedWibDate = {
        getFullYear: () => 2026,
        getMonth: () => 11,
        getDate: () => 28,
        toISOString: () => '2026-12-27T17:30:00.000Z',
      } as unknown as Date;

      expect(formatLocalDate(simulatedWibDate)).toBe('2026-12-28');
    });
  });

  describe('isValidCalendarDate', () => {
    it('accepts real YYYY-MM-DD calendar dates including leap days', () => {
      expect(isValidCalendarDate('2026-12-28')).toBe(true);
      expect(isValidCalendarDate('2026-01-05')).toBe(true);
      expect(isValidCalendarDate('2024-02-29')).toBe(true);
      expect(isValidCalendarDate('2000-02-29')).toBe(true);
    });

    it('rejects impossible calendar dates and malformed strings', () => {
      expect(isValidCalendarDate('2026-02-29')).toBe(false);
      expect(isValidCalendarDate('2026-02-31')).toBe(false);
      expect(isValidCalendarDate('2026-04-31')).toBe(false);
      expect(isValidCalendarDate('2026-13-01')).toBe(false);
      expect(isValidCalendarDate('2026-00-10')).toBe(false);
      expect(isValidCalendarDate('2026-01-00')).toBe(false);
      expect(isValidCalendarDate('28-12-2026')).toBe(false);
      expect(isValidCalendarDate('2026-12-28T00:00:00Z')).toBe(false);
    });
  });

  describe('parseStrictIsoTimestampMs / isValidStrictIsoTimestamp', () => {
    it('parses valid ISO-8601 timestamps with Z or explicit timezone offset', () => {
      expect(isValidStrictIsoTimestamp('2027-01-27T05:00:00Z')).toBe(true);
      expect(parseStrictIsoTimestampMs('2027-01-27T05:00:00Z')).toBe(
        Date.UTC(2027, 0, 27, 5, 0, 0, 0)
      );
      expect(parseStrictIsoTimestampMs('2027-01-27T12:00:00+07:00')).toBe(
        Date.UTC(2027, 0, 27, 5, 0, 0, 0)
      );
      expect(parseStrictIsoTimestampMs('2027-01-27T00:00:00.25-05:00')).toBe(
        Date.UTC(2027, 0, 27, 5, 0, 0, 250)
      );
      expect(isValidStrictIsoTimestamp('2028-02-29T23:59:59.999999Z')).toBe(
        true
      );
    });

    it('rejects timezone-less timestamps, impossible calendar dates, and invalid times', () => {
      expect(isValidStrictIsoTimestamp('2027-01-01T00:00:00')).toBe(false);
      expect(isValidStrictIsoTimestamp('2026-02-31T00:00:00Z')).toBe(false);
      expect(isValidStrictIsoTimestamp('2026-13-01T00:00:00Z')).toBe(false);
      expect(isValidStrictIsoTimestamp('2025-02-29T00:00:00Z')).toBe(false);
      expect(isValidStrictIsoTimestamp('2027-01-01T24:00:00Z')).toBe(false);
      expect(isValidStrictIsoTimestamp('2027-01-01T00:60:00Z')).toBe(false);
      expect(isValidStrictIsoTimestamp('2027-01-01T00:00:00+24:00')).toBe(
        false
      );
      expect(parseStrictIsoTimestampMs('2027-01-01T00:00:00')).toBeNull();
    });
  });

  describe('isValidStrictUtcIsoTimestamp', () => {
    it('accepts strict ISO-8601 UTC timestamps with Z, +00:00, or -00:00', () => {
      expect(isValidStrictUtcIsoTimestamp('2026-12-28T06:02:10Z')).toBe(true);
      expect(
        isValidStrictUtcIsoTimestamp('2026-12-28T06:02:10.123456Z')
      ).toBe(true);
      expect(isValidStrictUtcIsoTimestamp('2026-12-28T06:02:10+00:00')).toBe(
        true
      );
      expect(isValidStrictUtcIsoTimestamp('2026-12-28T06:02:10-00:00')).toBe(
        true
      );
    });

    it('rejects non-UTC offsets, timezone-less timestamps, and invalid calendar dates', () => {
      expect(isValidStrictUtcIsoTimestamp('2026-12-28T12:14:00+08:00')).toBe(
        false
      );
      expect(isValidStrictUtcIsoTimestamp('2026-12-28T12:14:00+07:00')).toBe(
        false
      );
      expect(isValidStrictUtcIsoTimestamp('2026-12-28T06:02:10-05:00')).toBe(
        false
      );
      expect(isValidStrictUtcIsoTimestamp('2026-12-28T06:02:10')).toBe(false);
      expect(isValidStrictUtcIsoTimestamp('2026-02-31T06:02:10Z')).toBe(false);
    });
  });

  describe('shiftCalendarDate', () => {
    it('shifts YYYY-MM-DD across month, leap-year, and year boundaries without UTC drift', () => {
      expect(shiftCalendarDate('2026-12-29', -1)).toBe('2026-12-28');
      expect(shiftCalendarDate('2026-03-01', -1)).toBe('2026-02-28');
      expect(shiftCalendarDate('2024-03-01', -1)).toBe('2024-02-29');
      expect(shiftCalendarDate('2026-01-01', -1)).toBe('2025-12-31');
      expect(shiftCalendarDate('2026-12-31', 1)).toBe('2027-01-01');
    });
  });

  describe('formatIndonesianDate', () => {
    it('formats YYYY-MM-DD into concise Indonesian display form without UTC conversion', () => {
      expect(formatIndonesianDate('2026-12-28')).toBe('28 Des 2026');
      expect(formatIndonesianDate('2026-01-05')).toBe('5 Jan 2026');
      expect(formatIndonesianDate('2026-05-01')).toBe('1 Mei 2026');
      expect(formatIndonesianDate('2026-08-17')).toBe('17 Agu 2026');
    });

    it('returns the original string unchanged for invalid calendar dates', () => {
      expect(formatIndonesianDate('2026-02-31')).toBe('2026-02-31');
      expect(formatIndonesianDate('2026-13-01')).toBe('2026-13-01');
      expect(formatIndonesianDate('not-a-date')).toBe('not-a-date');
    });
  });

  describe('formatRupiah', () => {
    it('formats integer Rupiah amounts with dot separators and no space after Rp', () => {
      expect(formatRupiah(25000)).toBe('Rp25.000');
      expect(formatRupiah(1500000)).toBe('Rp1.500.000');
      expect(formatRupiah(500)).toBe('Rp500');
      expect(formatRupiah(0)).toBe('Rp0');
      expect(formatRupiah(-125000)).toBe('-Rp125.000');
    });
  });
});
