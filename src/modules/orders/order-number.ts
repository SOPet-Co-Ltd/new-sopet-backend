export const BANGKOK_ORDER_TIME_ZONE = 'Asia/Bangkok';

/** Uppercase A–Z then lowercase a–z, each with sequence 01–99. */
export const MAX_DAILY_ORDER_NUMBERS = 52 * 99;

const SUFFIX_PER_LETTER = 99;

export const DAILY_ORDER_NUMBER_PATTERN = /^\d{6}[A-Za-z]\d{2}$/;

export class DailyOrderNumberExhaustedError extends Error {
  constructor() {
    super('Daily order number capacity exhausted');
    this.name = 'DailyOrderNumberExhaustedError';
  }
}

export function formatBangkokDayPrefix(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: BANGKOK_ORDER_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  }).formatToParts(date);

  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const year = parts.find((p) => p.type === 'year')?.value ?? '00';
  return `${day}${month}${year}`;
}

export function dailyOrderNumberFromIndex(dayPrefix: string, index: number): string {
  if (index < 1 || index > MAX_DAILY_ORDER_NUMBERS) {
    throw new RangeError(`Order index must be 1..${MAX_DAILY_ORDER_NUMBERS}`);
  }
  const zeroBased = index - 1;
  const letterGroup = Math.floor(zeroBased / SUFFIX_PER_LETTER);
  const seq = (zeroBased % SUFFIX_PER_LETTER) + 1;
  const letter = letterGroupToChar(letterGroup);
  return `${dayPrefix}${letter}${seq.toString().padStart(2, '0')}`;
}

export function parseDailyOrderNumberIndex(
  orderNumber: string,
  expectedPrefix: string,
): number | null {
  if (!DAILY_ORDER_NUMBER_PATTERN.test(orderNumber)) {
    return null;
  }
  const prefix = orderNumber.slice(0, 6);
  if (prefix !== expectedPrefix) {
    return null;
  }
  const letter = orderNumber.charAt(6);
  const seq = Number.parseInt(orderNumber.slice(7, 9), 10);
  if (seq < 1 || seq > SUFFIX_PER_LETTER) {
    return null;
  }
  const letterGroup = charToLetterGroup(letter);
  if (letterGroup === null) {
    return null;
  }
  return letterGroup * SUFFIX_PER_LETTER + seq;
}

export function nextDailyOrderNumberIndex(lastIndex: number | null): number {
  const next = (lastIndex ?? 0) + 1;
  if (next > MAX_DAILY_ORDER_NUMBERS) {
    throw new DailyOrderNumberExhaustedError();
  }
  return next;
}

/** Stable integer key for pg_advisory_xact_lock per Bangkok calendar day. */
export function advisoryLockKeyForDayPrefix(dayPrefix: string): number {
  const parsed = Number.parseInt(dayPrefix, 10);
  if (!Number.isSafeInteger(parsed)) {
    throw new RangeError('Invalid day prefix for advisory lock');
  }
  return parsed;
}

function letterGroupToChar(letterGroup: number): string {
  if (letterGroup >= 0 && letterGroup <= 25) {
    return String.fromCharCode(65 + letterGroup);
  }
  if (letterGroup >= 26 && letterGroup <= 51) {
    return String.fromCharCode(97 + (letterGroup - 26));
  }
  throw new RangeError('Letter group out of range');
}

function charToLetterGroup(letter: string): number | null {
  const code = letter.charCodeAt(0);
  if (code >= 65 && code <= 90) {
    return code - 65;
  }
  if (code >= 97 && code <= 122) {
    return 26 + (code - 97);
  }
  return null;
}
