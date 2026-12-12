import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ORDER_TOOL_FILES = [
  join(__dirname, 'orders-customers.ts'),
  join(__dirname, '../store/ops.ts'),
  join(__dirname, '../store/store-order-lookup.ts'),
];

/** Fields that are not on OrderType / AdminOrder and make the tool fail. */
const FORBIDDEN = ['paymentStatus', 'totalAmount', 'guestPayToken'];

const DETAIL_FILE = join(__dirname, '../store/store-order-lookup.ts');
const REQUIRED_DETAIL_FIELDS = ['shippingAddress', 'productName', 'guestName'];

describe('MCP order selection guard', () => {
  it('order tools do not select fields missing from the order schema', () => {
    for (const file of ORDER_TOOL_FILES) {
      const source = readFileSync(file, 'utf8');
      for (const field of FORBIDDEN) {
        expect(source).not.toContain(field);
      }
    }
  });

  it('store_get_order selects vendor fulfillment fields', () => {
    const source = readFileSync(DETAIL_FILE, 'utf8');
    for (const field of REQUIRED_DETAIL_FIELDS) {
      expect(source).toContain(field);
    }
  });
});
