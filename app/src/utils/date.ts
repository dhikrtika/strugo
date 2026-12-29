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

function getDaysInMonth(year: number, month: number): number {
  switch (month) {
    case 2: {
      const isLeapYear =
        (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      return isLeapYear ? 29 : 28;
    }
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

/**
 * Validates that a YYYY-MM-DD string represents an actual calendar date
 * (rejecting invalid months or impossible days such as 2026-02-31).
 */
export function isValidCalendarDate(isoDate: string): boolean {
  const match = ISO_DATE_PATTERN.exec(isoDate);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 1 || month < 1 || month > 12) {
    return false;
  }

  return day >= 1 && day <= getDaysInMonth(year, month);
}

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
  const trimmed = isoDate.trim();
  if (!isValidCalendarDate(trimmed)) {
    return isoDate;
  }

  const match = ISO_DATE_PATTERN.exec(trimmed);
  if (!match) {
    return isoDate;
  }

  const year = match[1];
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);

  return `${day} ${INDONESIAN_MONTHS_SHORT[monthIndex]} ${year}`;
}

/**
 * Formats integer Rupiah values per docs/api.md and DESIGN.md:
 * dot thousands separator, no space after Rp, minus before Rp (e.g. Rp25.000, -Rp125.000).
 */
export function formatRupiah(amount: number): string {
  const truncated = Math.trunc(amount);
  const isNegative = truncated < 0;
  const digits = Math.abs(truncated)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return isNegative ? `-Rp${digits}` : `Rp${digits}`;
}
