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
const STRICT_ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](\d{2}):(\d{2}))$/;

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

/**
 * Strictly parses an ISO-8601 timestamp requiring a real calendar date,
 * valid wall-clock time, and explicit timezone (`Z` or `±HH:MM`).
 * Returns UTC epoch milliseconds or null when invalid.
 */
export function parseStrictIsoTimestampMs(value: string): number | null {
  const trimmed = value.trim();
  const match = STRICT_ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fractional = match[7];
  const timezone = match[8];

  if (!isValidCalendarDate(`${match[1]}-${match[2]}-${match[3]}`)) {
    return null;
  }

  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  let offsetMs = 0;
  if (timezone !== 'Z') {
    const offsetHours = Number(match[9]);
    const offsetMinutes = Number(match[10]);
    if (offsetHours > 23 || offsetMinutes > 59) {
      return null;
    }
    const sign = timezone.startsWith('+') ? 1 : -1;
    offsetMs = sign * (offsetHours * 60 + offsetMinutes) * 60_000;
  }

  const milliseconds = fractional
    ? Number(fractional.slice(0, 3).padEnd(3, '0'))
    : 0;

  const utcMs =
    Date.UTC(year, month - 1, day, hour, minute, second, milliseconds) -
    offsetMs;

  return Number.isFinite(utcMs) ? utcMs : null;
}

export function isValidStrictIsoTimestamp(value: string): boolean {
  return parseStrictIsoTimestampMs(value) !== null;
}

/**
 * Strictly validates an ISO-8601 UTC timestamp requiring a real calendar date,
 * valid wall-clock time, and an explicit UTC timezone (`Z`, `+00:00`, `-00:00`).
 */
export function isValidStrictUtcIsoTimestamp(value: string): boolean {
  if (parseStrictIsoTimestampMs(value) === null) {
    return false;
  }

  const match = STRICT_ISO_TIMESTAMP_PATTERN.exec(value.trim());
  if (!match) {
    return false;
  }

  const timezone = match[8];
  return timezone === 'Z' || timezone === '+00:00' || timezone === '-00:00';
}

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Shifts a YYYY-MM-DD calendar date by a whole number of days using pure
 * Gregorian calendar math without local timezone or DST drift.
 */
export function shiftCalendarDate(isoDate: string, deltaDays: number): string {
  const normalizedBase = isValidCalendarDate(isoDate.trim())
    ? isoDate.trim()
    : formatLocalDate();
  const match = ISO_DATE_PATTERN.exec(normalizedBase);
  if (!match) {
    return normalizedBase;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const shifted = new Date(
    Date.UTC(year, month - 1, day + Math.trunc(deltaDays))
  );

  const outYear = String(shifted.getUTCFullYear()).padStart(4, '0');
  const outMonth = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const outDay = String(shifted.getUTCDate()).padStart(2, '0');
  return `${outYear}-${outMonth}-${outDay}`;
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
