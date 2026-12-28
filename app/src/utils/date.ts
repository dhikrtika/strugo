const INDONESIAN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a YYYY-MM-DD calendar date into concise Indonesian form (e.g. "28 Des 2026")
 * using plain calendar parts without Date/UTC conversion.
 */
export function formatIndonesianDate(isoDate: string): string {
  const match = ISO_DATE_PATTERN.exec(isoDate.trim());
  if (!match) {
    return isoDate;
  }

  const year = match[1];
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);

  if (
    monthIndex < 0 ||
    monthIndex >= INDONESIAN_MONTHS_SHORT.length ||
    day < 1 ||
    day > 31
  ) {
    return isoDate;
  }

  return `${day} ${INDONESIAN_MONTHS_SHORT[monthIndex]} ${year}`;
}

/**
 * Formats integer Rupiah values per docs/api.md & DESIGN.md:
 * dot thousands separator, no space after Rp, minus before Rp (e.g. Rp25.000, -Rp125.000).
 */
export function formatRupiah(nominal: number): string {
  const truncated = Math.trunc(nominal);
  const isNegative = truncated < 0;
  const digits = Math.abs(truncated)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return isNegative ? `-Rp${digits}` : `Rp${digits}`;
}
