import { DashboardEventsService } from '../../src/modules/dashboard-events/dashboard-events.service';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { ProductsResolver } from '../../src/modules/products/products.resolver';
import { ProductsService } from '../../src/modules/products/products.service';
import { StoresService } from '../../src/modules/stores/stores.service';
import { TaxonomyResolver } from '../../src/modules/taxonomy/taxonomy.resolver';
import { TaxonomyService } from '../../src/modules/taxonomy/taxonomy.service';
import { AppGraphqlResolver } from '../../src/graphql/app.resolver';
import { GraphqlContextFactory } from '../../src/graphql/loaders/graphql-context.factory';
import { Product } from '../../src/database/entities/product.entity';
import { ProductVariant } from '../../src/database/entities/product-variant.entity';
import { ProductImage } from '../../src/database/entities/product-image.entity';
import { Store } from '../../src/database/entities/store.entity';
import { User } from '../../src/database/entities/user.entity';
import { StoreMember } from '../../src/database/entities/store-member.entity';
import { Category } from '../../src/database/entities/category.entity';
import { Tag } from '../../src/database/entities/tag.entity';
import { PetType } from '../../src/database/entities/pet-type.entity';
import { Brand } from '../../src/database/entities/brand.entity';
import { Order } from '../../src/database/entities/order.entity';
import { OrderItem } from '../../src/database/entities/order-item.entity';
import { CartItem } from '../../src/database/entities/cart-item.entity';
import { AuditLog } from '../../src/database/entities/audit-log.entity';
import { AnalyticsService } from '../../src/modules/analytics/analytics.service';
import { SearchAnalyticsService } from '../../src/modules/search/search-analytics.service';
import { SearchRepository } from '../../src/modules/search/search.repository';
import { PersonalizationService } from '../../src/modules/search/personalization.service';
import { SearchSettingsService } from '../../src/modules/search/search-settings.service';
import { SearchKeywordService } from '../../src/modules/search/search-keyword.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { StorageService } from '../../src/modules/storage/storage.service';
import { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service';
import { ShippingOptionsService } from '../../src/modules/stores/shipping-options.service';
import { StoreSuspensionHoldService } from '../../src/modules/orders/store-suspension-hold.service';
import { EmailDeliveryService } from '../../src/modules/email/email-delivery.service';
import { createTypeOrmTestOptions } from './typeorm-test.config';
import { iamE2eEntities, iamE2eProviders } from './iam-e2e.providers';

export interface SearchTaxonomyGraphqlE2eHarness {
  app: INestApplication;
  moduleFixture: TestingModule;
}

export const searchTaxonomyGraphqlMockProviders = [
  {
    provide: AnalyticsService,
    useValue: {
      getProductSoldCounts: jest.fn().mockResolvedValue([]),
    },
  },
  {
    provide: SearchAnalyticsService,
    useValue: {
      recordSearchEvent: jest.fn(),
    },
  },
  {
    provide: SearchRepository,
    useValue: {
      fetchProductPersonalizationMeta: jest.fn().mockResolvedValue([]),
    },
  },
  {
    provide: PersonalizationService,
    useValue: {
      buildProfile: jest.fn().mockResolvedValue(null),
      reorderIds: jest.fn((ids: string[]) => ids),
    },
  },
  {
    provide: SearchSettingsService,
    useValue: {
      getRankingWeights: jest.fn().mockResolvedValue({}),
    },
  },
  {
    provide: SearchKeywordService,
    useValue: {
      getProductKeywords: jest.fn().mockResolvedValue({
        productId: '',
        productName: '',
        searchKeywords: [],
        searchKeywordsManual: [],
        searchKeywordsExcluded: [],
        searchKeywordsLearned: [],
      }),
      assignKeywordsToProduct: jest.fn().mockResolvedValue(undefined),
    },
  },
  {
    provide: NotificationsService,
    useValue: {
      notifyTaxonomyProposal: jest.fn(),
      notifyStoreStatusChanged: jest.fn(),
    },
  },
  {
    provide: DashboardEventsService,
    useValue: { publish: jest.fn().mockResolvedValue(undefined) },
  },
  {
    provide: StorageService,
    useValue: {
      assertFolderImageUrl: jest.fn().mockResolvedValue(undefined),
    },
  },
  {
    provide: AuditLogsService,
    useValue: {
      log: jest.fn(),
    },
  },
  {
    provide: ShippingOptionsService,
    useValue: {
      hasShippingOptions: jest.fn().mockResolvedValue(true),
      countByStore: jest.fn().mockResolvedValue(1),
      findByStore: jest.fn().mockResolvedValue([]),
    },
  },
  {
    provide: StoreSuspensionHoldService,
    useValue: {
      applyHoldForStore: jest.fn().mockResolvedValue({ ordersTouched: 0, itemsHeld: 0 }),
      restoreHoldForStore: jest.fn().mockResolvedValue({ ordersTouched: 0, itemsRestored: 0 }),
    },
  },
  {
    provide: EmailDeliveryService,
    useValue: {
      sendVendorInvite: jest.fn().mockResolvedValue(undefined),
      sendVendorAccountSuspended: jest.fn().mockResolvedValue(undefined),
    },
  },
];

/**
 * Boots Nest + GraphQL + real PostgreSQL for search-taxonomy integration suites.
 * Peripheral I/O (Redis, BullMQ, embedding, storage) stays mocked per design doc boundaries.
 */
export async function createSearchTaxonomyGraphqlE2eHarness(): Promise<SearchTaxonomyGraphqlE2eHarness> {
  const moduleFixture = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      TypeOrmModule.forRoot(createTypeOrmTestOptions()),
      TypeOrmModule.forFeature([
        Product,
        ProductVariant,
        ProductImage,
        Store,
        User,
        StoreMember,
        Category,
        Tag,
        PetType,
        Brand,
        Order,
        OrderItem,
        CartItem,
        AuditLog,
        ...iamE2eEntities,
      ]),
      GraphQLModule.forRoot<ApolloDriverConfig>({
        driver: ApolloDriver,
        autoSchemaFile: true,
        context: ({ req, res }: { req: unknown; res: unknown }) => ({ req, res }),
      }),
    ],
    providers: [
      AppGraphqlResolver,
      ProductsResolver,
      ProductsService,
      StoresService,
      ...iamE2eProviders,
      TaxonomyResolver,
      TaxonomyService,
      GraphqlContextFactory,
      ...searchTaxonomyGraphqlMockProviders,
    ],
  }).compile();

  const app = moduleFixture.createNestApplication();
  await app.init();

  return { app, moduleFixture };
}

export async function closeSearchTaxonomyGraphqlE2eHarness(
  harness: SearchTaxonomyGraphqlE2eHarness | undefined,
): Promise<void> {
  if (harness?.app) {
    await harness.app.close();
  }
}
