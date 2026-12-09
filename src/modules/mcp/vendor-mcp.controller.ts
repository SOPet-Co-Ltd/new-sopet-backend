import { Controller, Get, HttpCode, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Public } from '../../common/decorators';
import { ApiKeyGuard } from '../api-keys/guards/api-key.guard';
import { ApiKeyRateLimitGuard } from '../api-keys/guards/api-key-rate-limit.guard';
import { ApiKeyAuth, type ApiKeyAuthContext } from '../api-keys/decorators/api-key-auth.decorator';
import { getVendorMcpCatalog } from './vendor-domains';
import { VendorMcpService } from './vendor-mcp.service';

@Public()
@SkipThrottle()
@Controller('mcp')
export class VendorMcpController {
  private readonly logger = new Logger(VendorMcpController.name);

  constructor(private readonly vendorMcp: VendorMcpService) {}

  @Get('vendor/catalog')
  catalog() {
    return {
      version: '0.1.0',
      domains: getVendorMcpCatalog(),
      auth: 'Authorization: Bearer <STORE_API_KEY> or X-Api-Key',
      note: 'POST to /mcp/vendor/{storeId}/ with the store API key (one MCP with all vendor tools).',
    };
  }

  @Post(['vendor/:storeId', 'vendor/:storeId/'])
  @HttpCode(200)
  @UseGuards(ApiKeyGuard, ApiKeyRateLimitGuard)
  async handlePost(
    @Req() req: Request,
    @Res() res: Response,
    @ApiKeyAuth() apiKeyAuth: ApiKeyAuthContext,
  ): Promise<void> {
    const server = await this.vendorMcp.createStoreServer(apiKeyAuth);

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
    } catch (error) {
      this.logger.error(
        'Vendor MCP HTTP error',
        error instanceof Error ? error.stack : String(error),
      );
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  }
}
