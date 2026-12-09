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

    const server = new McpServer({
      name: 'sopet-vendor-mcp',
      version: '0.1.0',
    });
    registerAllVendorMcpTools(server, ctx);

    this.logger.debug(`Vendor MCP session store=${apiKeyAuth.storeId}`);
    return server;
  }
}
