import { formatIndonesianDate, formatLocalDate, formatRupiah } from './date';

describe('date & rupiah utils', () => {
  describe('formatLocalDate', () => {
    it('memformat tanggal lokal dengan padding dua digit untuk bulan dan hari', () => {
      const localDate = new Date(2026, 0, 5, 14, 30, 0);
      expect(formatLocalDate(localDate)).toBe('2026-01-05');
    });

    it('memakai komponen tanggal lokal bukan UTC saat melintasi batas hari', () => {
      const earlyMorningLocal = new Date(2026, 11, 28, 0, 15, 0);
      expect(formatLocalDate(earlyMorningLocal)).toBe('2026-12-28');

      const lateNightLocal = new Date(2026, 11, 28, 23, 45, 0);
      expect(formatLocalDate(lateNightLocal)).toBe('2026-12-28');
    });

    it('tetap memakai tanggal lokal walau tanggal UTC berbeda satu hari', () => {
      // Simulasi perangkat di WIB (UTC+7): 2026-12-28 00:30 WIB adalah 2026-12-27 17:30 UTC.
      const fakeWibDate = {
        getFullYear: () => 2026,
        getMonth: () => 11,
        getDate: () => 28,
        toISOString: () => '2026-12-27T17:30:00.000Z',
      } as unknown as Date;

      expect(formatLocalDate(fakeWibDate)).toBe('2026-12-28');
    });
  });

  describe('formatIndonesianDate', () => {
    it('memformat YYYY-MM-DD ke tanggal Indonesia ringkas tanpa konversi UTC', () => {
      expect(formatIndonesianDate('2026-12-28')).toBe('28 Des 2026');
      expect(formatIndonesianDate('2026-01-05')).toBe('5 Jan 2026');
      expect(formatIndonesianDate('2026-05-01')).toBe('1 Mei 2026');
      expect(formatIndonesianDate('2026-08-17')).toBe('17 Agu 2026');
    });

    it('mengembalikan string asli bila format tanggal tidak valid', () => {
      expect(formatIndonesianDate('2026-13-01')).toBe('2026-13-01');
      expect(formatIndonesianDate('bukan-tanggal')).toBe('bukan-tanggal');
    });
  });

  describe('formatRupiah', () => {
    it('memformat angka nominal rupiah dengan pemisah titik tanpa spasi setelah Rp', () => {
      expect(formatRupiah(25000)).toBe('Rp25.000');
      expect(formatRupiah(1500000)).toBe('Rp1.500.000');
      expect(formatRupiah(500)).toBe('Rp500');
      expect(formatRupiah(0)).toBe('Rp0');
      expect(formatRupiah(-125000)).toBe('-Rp125.000');
    });
  });
});
