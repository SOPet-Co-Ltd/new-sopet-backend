import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from './graphql/client';
import { allTools } from './tools/registry';
import { errorResult, jsonResult } from './tools/types';

export const VENDOR_MCP_DOMAINS = [
  'orders',
  'customers',
  'promotions',
  'products',
  'campaigns',
  'reviews',
  'store',
] as const;

export type VendorMcpDomain = (typeof VENDOR_MCP_DOMAINS)[number];

/** Money-moving payout requests and API key secret issuance stay off the vendor MCP. */
export const EXCLUDED_VENDOR_MCP_TOOL_NAMES = [
  'vendor_request_payout',
  'vendor_cancel_payout_request',
  'vendor_request_manual_payout',
  'store_create_api_key',
  'store_revoke_api_key',
] as const;

const DOMAIN_DESCRIPTIONS: Record<VendorMcpDomain, string> = {
  orders:
    'List and look up orders by number or id (full customer, ship-to, items, audit). Acknowledge, ship, cancel, mark COD paid.',
  customers:
    'List and view customers who ordered from the store, plus monthly customer cohort summary (read-only).',
  promotions: 'List, view, create, update, and delete store promotions.',
  products: 'Manage store products: CRUD, publish, variants, and images.',
  campaigns: 'List, view, create, update, and delete sale campaigns.',
  reviews: 'List product reviews, ratings summary, and create or update store replies.',
  store:
    'Store profile, shipping, dashboard analytics, payouts (read), team, notifications, and API key prefixes.',
};

const DOMAIN_TOOL_NAMES: Record<VendorMcpDomain, readonly string[]> = {
  orders: [
    'store_list_orders',
    'store_get_order',
    'store_acknowledge_order',
    'store_ship_order',
    'store_cancel_order',
    'store_mark_order_paid',
  ],
  customers: [
    'vendor_list_customers',
    'vendor_get_customer',
    'vendor_get_customer_detail',
    'store_get_customer_summary',
  ],
  promotions: [
    'store_list_promotions',
    'store_get_promotion',
    'store_create_promotion',
    'store_update_promotion',
    'store_delete_promotion',
  ],
  products: [
    'store_list_products',
    'store_get_product',
    'store_create_product',
    'store_update_product',
    'store_delete_product',
    'store_publish_product',
    'store_publish_products',
    'store_get_publish_checklist',
    'store_sync_product_variants',
    'store_add_product_image',
  ],
  campaigns: [
    'store_list_sale_campaigns',
    'store_get_sale_campaign',
    'store_create_sale_campaign',
    'store_update_sale_campaign',
    'store_delete_sale_campaign',
  ],
  reviews: [
    'store_list_reviews',
    'store_get_review_summary',
    'store_create_review_reply',
    'store_update_review_reply',
  ],
  store: [
    'store_get_settings',
    'store_update_settings',
    'store_list_shipping_options',
    'store_create_shipping_option',
    'store_update_shipping_option',
    'store_delete_shipping_option',
    'store_get_analytics',
    'vendor_get_payout_summary',
    'vendor_list_payouts',
    'store_list_members',
    'store_list_invitations',
    'store_list_notifications',
    'store_get_unread_notifications_count',
    'store_list_store_requests',
    'store_list_api_keys',
    'vendor_list_my_stores',
  ],
};

export function parseVendorMcpDomain(value: string): VendorMcpDomain | null {
  const normalized = value.trim().toLowerCase();
  return (VENDOR_MCP_DOMAINS as readonly string[]).includes(normalized)
    ? (normalized as VendorMcpDomain)
    : null;
}

export function getVendorMcpCatalog(): Array<{
  domain: VendorMcpDomain;
  description: string;
  tools: Array<{ name: string; description: string }>;
}> {
  const byName = new Map(allTools().map((tool) => [tool.name, tool]));

  return VENDOR_MCP_DOMAINS.map((domain) => ({
    domain,
    description: DOMAIN_DESCRIPTIONS[domain],
    tools: DOMAIN_TOOL_NAMES[domain].map((name) => {
      const tool = byName.get(name);
      return {
        name,
        description: tool?.description ?? '',
      };
    }),
  }));
}

export function allVendorMcpToolNames(): Set<string> {
  const names = new Set<string>();
  for (const domain of VENDOR_MCP_DOMAINS) {
    for (const name of DOMAIN_TOOL_NAMES[domain]) {
      names.add(name);
    }
  }
  for (const excluded of EXCLUDED_VENDOR_MCP_TOOL_NAMES) {
    names.delete(excluded);
  }
  return names;
}

function registerVendorMcpTools(server: McpServer, ctx: ToolContext, allowed: Set<string>): void {
  const hasVendor = ctx.sessions.has('vendor');

  for (const tool of allTools()) {
    if (!allowed.has(tool.name)) {
      continue;
    }
    if ((EXCLUDED_VENDOR_MCP_TOOL_NAMES as readonly string[]).includes(tool.name)) {
      continue;
    }
    if (tool.role === 'admin') {
      continue;
    }
    if (tool.role === 'vendor' && !hasVendor) {
      continue;
    }
    if (tool.role === 'store' && !hasVendor) {
      continue;
    }

    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
      async (args) => {
        try {
          const result = await tool.execute(args, ctx);
          return jsonResult(result);
        } catch (error) {
          return errorResult(error);
        }
      },
    );
  }
}

export function registerVendorDomainTools(
  server: McpServer,
  ctx: ToolContext,
  domain: VendorMcpDomain,
): void {
  registerVendorMcpTools(server, ctx, new Set(DOMAIN_TOOL_NAMES[domain]));
}

/** Single vendor MCP — all store-scoped tools (orders, products, promotions, etc.). */
export function registerAllVendorMcpTools(server: McpServer, ctx: ToolContext): void {
  registerVendorMcpTools(server, ctx, allVendorMcpToolNames());
}

export function vendorMcpEndpointPath(storeId: string): string {
  return `/mcp/vendor/${storeId}/`;
}
