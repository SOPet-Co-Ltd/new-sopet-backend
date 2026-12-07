import { BadRequestException } from '@nestjs/common';

/** A catalog sell price the customer can be charged. Compare-at and campaign math are separate. */
export function isPositiveSellPrice(price: number): boolean {
  return Number.isFinite(price) && price > 0;
}

/** iss-0079 — reject 0 and negative sell prices. Does not apply to compare-at or a sale computed later. */
export function assertPositiveSellPrice(price: number): void {
  if (!isPositiveSellPrice(price)) {
    throw new BadRequestException({
      code: 'INVALID_PRICE',
      message: 'Price must be greater than 0',
    });
  }
}
