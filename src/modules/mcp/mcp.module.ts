import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { AuthModule } from '../auth/auth.module';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';
import { VendorMcpController } from './vendor-mcp.controller';
import { VendorMcpService } from './vendor-mcp.service';

@Module({
  imports: [ApiKeysModule, AuthModule],
  controllers: [McpController, VendorMcpController],
  providers: [McpService, VendorMcpService],
  exports: [McpService, VendorMcpService],
})
export class McpModule {}
