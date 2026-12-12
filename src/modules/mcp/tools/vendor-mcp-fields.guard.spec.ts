import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allVendorMcpToolNames } from '../vendor-domains';

const FORBIDDEN_IN_VENDOR_READS = ['guestPayToken'];

function vendorMcpToolSources(): string {
  const files = [
    join(__dirname, 'store/ops.ts'),
    join(__dirname, 'store/products.ts'),
    join(__dirname, 'store/store-order-lookup.ts'),
    join(__dirname, 'store/vendor-reads.ts'),
    join(__dirname, 'vendor/only.ts'),
  ];
  return files.map((file) => readFileSync(file, 'utf8')).join('\n');
}

describe('vendor MCP read field guard', () => {
  it('vendor-exposed tools never select guestPayToken', () => {
    const source = vendorMcpToolSources();
    for (const field of FORBIDDEN_IN_VENDOR_READS) {
      expect(source).not.toContain(field);
    }
  });

  it('store_get_product includes stockQuantity', () => {
    const products = readFileSync(join(__dirname, 'store/products.ts'), 'utf8');
    expect(products).toContain('stockQuantity');
  });

  it('store_get_promotion includes discountValue', () => {
    const ops = readFileSync(join(__dirname, 'store/ops.ts'), 'utf8');
    expect(ops).toMatch(/store_get_promotion[\s\S]*discountValue/);
  });

  it('vendor_get_payout_summary includes availableBalance', () => {
    const only = readFileSync(join(__dirname, 'vendor/only.ts'), 'utf8');
    expect(only).toContain('availableBalance');
  });

  it('store_list_api_keys is exposed but create_api_key is not on vendor MCP', () => {
    const exposed = allVendorMcpToolNames();
    expect(exposed.has('store_list_api_keys')).toBe(true);
    expect(exposed.has('store_create_api_key')).toBe(false);
    expect(exposed.has('vendor_get_payout_summary')).toBe(true);

    const opsSource = readFileSync(join(__dirname, 'store/ops.ts'), 'utf8');
    expect(opsSource).toContain('store_create_api_key');
    expect(opsSource).toMatch(/store_create_api_key[\s\S]*secret/);
    expect(exposed.has('store_create_api_key')).toBe(false);
  });
});
