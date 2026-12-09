import { Test, TestingModule } from '@nestjs/testing';
import { ApiKeyGuard } from '../api-keys/guards/api-key.guard';
import { ApiKeyRateLimitGuard } from '../api-keys/guards/api-key-rate-limit.guard';
import { VendorMcpController } from './vendor-mcp.controller';
import { VendorMcpService } from './vendor-mcp.service';
import { VENDOR_MCP_DOMAINS } from './vendor-domains';

describe('VendorMcpController', () => {
  let controller: VendorMcpController;
  let vendorMcp: { createStoreServer: jest.Mock };

  beforeEach(async () => {
    vendorMcp = {
      createStoreServer: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [VendorMcpController],
      providers: [{ provide: VendorMcpService, useValue: vendorMcp }],
    })
      .overrideGuard(ApiKeyGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ApiKeyRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(VendorMcpController);
  });

  it('returns vendor MCP catalog with seven domains', () => {
    const result = controller.catalog();
    expect(result.domains).toHaveLength(VENDOR_MCP_DOMAINS.length);
    expect(result.domains.map((d) => d.domain)).toEqual([...VENDOR_MCP_DOMAINS]);
    expect(result.note).toContain('/mcp/vendor/{storeId}/');
  });
});
