import { BadRequestException } from '@nestjs/common';
import { assertPositiveSellPrice, isPositiveSellPrice } from './sell-price';

// iss-0079 — a 0 baht sell price must be rejected before it is stored.
describe('assertPositiveSellPrice', () => {
  it('rejects 0 and negative prices', () => {
    expect(isPositiveSellPrice(0)).toBe(false);
    expect(isPositiveSellPrice(-1)).toBe(false);

    expect(() => assertPositiveSellPrice(0)).toThrow(BadRequestException);
    expect(() => assertPositiveSellPrice(-10)).toThrow(BadRequestException);

    try {
      assertPositiveSellPrice(0);
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'INVALID_PRICE',
        message: 'Price must be greater than 0',
      });
    }
  });

  it('accepts a positive price, including one satang', () => {
    expect(isPositiveSellPrice(0.01)).toBe(true);
    expect(isPositiveSellPrice(199)).toBe(true);
    expect(() => assertPositiveSellPrice(0.01)).not.toThrow();
    expect(() => assertPositiveSellPrice(199)).not.toThrow();
  });
});
