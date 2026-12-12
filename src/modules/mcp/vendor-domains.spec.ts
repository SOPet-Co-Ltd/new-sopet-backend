import {
  EXCLUDED_VENDOR_MCP_TOOL_NAMES,
  VENDOR_MCP_DOMAINS,
  allVendorMcpToolNames,
  getVendorMcpCatalog,
  parseVendorMcpDomain,
  vendorMcpEndpointPath,
} from './vendor-domains';
import { allTools } from './tools/registry';

describe('vendor MCP domains', () => {
  it('exposes seven vendor MCP domains', () => {
    expect(VENDOR_MCP_DOMAINS).toHaveLength(7);
    expect(VENDOR_MCP_DOMAINS).toEqual([
      'orders',
      'customers',
      'promotions',
      'products',
      'campaigns',
      'reviews',
      'store',
    ]);
  });

  it('catalog lists every tool for each domain and excludes payout requests and API key mutations', () => {
    const catalog = getVendorMcpCatalog();
    expect(catalog).toHaveLength(7);

    const allCatalogToolNames = catalog.flatMap((entry) => entry.tools.map((t) => t.name));

    for (const excluded of EXCLUDED_VENDOR_MCP_TOOL_NAMES) {
      expect(allCatalogToolNames).not.toContain(excluded);
    }

    expect(allCatalogToolNames).toContain('vendor_get_payout_summary');
    expect(allCatalogToolNames).toContain('store_get_order');
    expect(allCatalogToolNames).toContain('store_get_analytics');

    for (const entry of catalog) {
      expect(entry.tools.length).toBeGreaterThan(0);
      for (const tool of entry.tools) {
        const definition = allTools().find((t) => t.name === tool.name);
        expect(definition).toBeDefined();
        expect(tool.description).toBeTruthy();
      }
    }
  });

  it('parses known domains and rejects unknown', () => {
    expect(parseVendorMcpDomain('orders')).toBe('orders');
    expect(parseVendorMcpDomain('payout')).toBeNull();
    expect(parseVendorMcpDomain('')).toBeNull();
  });

  it('uses a single store-scoped endpoint path with trailing slash', () => {
    const storeId = '7659fe24-fd2a-41d6-b763-ac9e5f23bfe3';
    expect(vendorMcpEndpointPath(storeId)).toBe(`/mcp/vendor/${storeId}/`);
    expect(allVendorMcpToolNames().size).toBeGreaterThan(20);
  });
});
