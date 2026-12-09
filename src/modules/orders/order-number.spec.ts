import {
  advisoryLockKeyForDayPrefix,
  dailyOrderNumberFromIndex,
  formatBangkokDayPrefix,
  MAX_DAILY_ORDER_NUMBERS,
  nextDailyOrderNumberIndex,
  parseDailyOrderNumberIndex,
  DailyOrderNumberExhaustedError,
} from './order-number';

describe('order-number', () => {
  describe('formatBangkokDayPrefix', () => {
    it('uses Asia/Bangkok calendar date (UTC instant on next Bangkok day)', () => {
      // 2026-12-09 17:30:00 UTC = 2026-12-10 00:30:00 in Bangkok
      const instant = new Date('2026-12-09T17:30:00.000Z');
      expect(formatBangkokDayPrefix(instant)).toBe('101226');
    });
  });

  describe('dailyOrderNumberFromIndex', () => {
    const prefix = '101226';

    it('starts the day at A01', () => {
      expect(dailyOrderNumberFromIndex(prefix, 1)).toBe('101226A01');
    });

    it('rolls A99 to B01', () => {
      expect(dailyOrderNumberFromIndex(prefix, 99)).toBe('101226A99');
      expect(dailyOrderNumberFromIndex(prefix, 100)).toBe('101226B01');
    });

    it('rolls Z99 to a01', () => {
      expect(dailyOrderNumberFromIndex(prefix, 26 * 99)).toBe('101226Z99');
      expect(dailyOrderNumberFromIndex(prefix, 26 * 99 + 1)).toBe('101226a01');
    });

    it('ends at z99', () => {
      expect(dailyOrderNumberFromIndex(prefix, MAX_DAILY_ORDER_NUMBERS)).toBe('101226z99');
    });
  });

  describe('parseDailyOrderNumberIndex', () => {
    const prefix = '101226';

    it('parses suffix back to index', () => {
      expect(parseDailyOrderNumberIndex('101226A01', prefix)).toBe(1);
      expect(parseDailyOrderNumberIndex('101226B01', prefix)).toBe(100);
      expect(parseDailyOrderNumberIndex('101226a01', prefix)).toBe(26 * 99 + 1);
    });

    it('rejects wrong prefix or non-daily formats', () => {
      expect(parseDailyOrderNumberIndex('101225A01', prefix)).toBeNull();
      expect(parseDailyOrderNumberIndex('ORD-ABC', prefix)).toBeNull();
    });
  });

  describe('nextDailyOrderNumberIndex', () => {
    it('returns 1 when no prior order', () => {
      expect(nextDailyOrderNumberIndex(null)).toBe(1);
    });

    it('throws after z99', () => {
      expect(() => nextDailyOrderNumberIndex(MAX_DAILY_ORDER_NUMBERS)).toThrow(
        DailyOrderNumberExhaustedError,
      );
    });
  });

  describe('advisoryLockKeyForDayPrefix', () => {
    it('maps DDMMYY to integer lock key', () => {
      expect(advisoryLockKeyForDayPrefix('101226')).toBe(101226);
    });
  });
});
