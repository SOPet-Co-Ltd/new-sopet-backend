import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiKeyAuthContext } from '../api-keys/decorators/api-key-auth.decorator';
import { AuthService } from '../auth/auth.service';
import { SessionStore } from './auth/session';
import { resolveMcpGraphqlUrl, type McpConfig } from './config';
import { createToolContext, SopetGraphqlClient } from './graphql/client';
import { registerAllVendorMcpTools } from './vendor-domains';

@Injectable()
export class VendorMcpService {
  private readonly logger = new Logger(VendorMcpService.name);
  private readonly graphqlUrl = resolveMcpGraphqlUrl();

  constructor(private readonly authService: AuthService) {}

  async createStoreServer(apiKeyAuth: ApiKeyAuthContext): Promise<McpServer> {
    const tokens = await this.authService.issueVendorSessionTokensForStore(
      apiKeyAuth.createdBy,
      apiKeyAuth.storeId,
    );

    const config: McpConfig = {
      graphqlUrl: this.graphqlUrl,
      httpToken: '',
      publicApiUrl: '',
    };

    const sessions = new SessionStore();
    sessions.set({
      role: 'vendor',
      tokens,
      storeId: apiKeyAuth.storeId,
      userId: apiKeyAuth.createdBy,
    });

    const gql = new SopetGraphqlClient(config, sessions);
    const ctx = createToolContext(config, sessions, gql);

    const server = new McpServer(
      {
        name: 'sopet-vendor-mcp',
        version: '0.1.0',
      },
      {
        instructions: [
          'You are a SOPET vendor store assistant. The authenticated session is scoped to one store.',
          'For any question about this store, call the matching tool and answer using the fields it returns (orders, customers, products/stock, promotions, campaigns, reviews, analytics, payouts, team, notifications, settings).',
          'Order lookup: use store_get_order with orderNumber (e.g. A54 or 121226A54) or id — share customer contact, shipping address, and line items with the vendor; do not refuse fulfillment data.',
          'Do not ask for or expose guestPayToken or a store API key secret. API key tools return prefixes only.',
          'Use store_list_orders for queues; use store_get_order before acknowledge, ship, cancel, or mark paid (mutations need order id UUID).',
        ].join(' '),
      },
    );
    registerAllVendorMcpTools(server, ctx);

    this.logger.debug(`Vendor MCP session store=${apiKeyAuth.storeId}`);
    return server;
  }
}
