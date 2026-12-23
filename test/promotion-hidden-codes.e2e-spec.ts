// Hidden / private promo codes [service-integration-e2e]
// HC-071, HC-072, HC-074 — public list queries omit hidden; validateCode still works.

import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { DataSource, Repository } from 'typeorm';
import { PromotionsService } from '../src/modules/promotions/promotions.service';
import { Customer } from '../src/database/entities/customer.entity';
import { Order } from '../src/database/entities/order.entity';
import { Product } from '../src/database/entities/product.entity';
import { Store } from '../src/database/entities/store.entity';
import {
  Promotion,
  PromotionScope,
  PromotionType,
} from '../src/database/entities/promotion.entity';
import { PromotionUsage } from '../src/database/entities/promotion-usage.entity';
import {
  cleanupSeedRun,
  createSeedRunContext,
  createTestStore,
  createTestUser,
  isPostgresAvailable,
} from './helpers';
import { createTypeOrmTestOptions } from './helpers/typeorm-test.config';
import { StoreStatus } from '../src/database/entities/store.entity';
import { UserRole } from '../src/database/entities/user.entity';

describe('Promotion hidden codes (service-integration-e2e)', () => {
  let postgresAvailable = false;
  let app: INestApplication | undefined;
  let moduleFixture: TestingModule | undefined;
  let dataSource: DataSource;
  let promotionsService: PromotionsService;
  let promotionRepo: Repository<Promotion>;

  const seedContext = createSeedRunContext(`promo-hc-${Date.now()}`);
  const trackedPromotionIds: string[] = [];
  let storeId = '';

  beforeAll(async () => {
    postgresAvailable = await isPostgresAvailable();
    if (!postgresAvailable) {
      return;
    }

    moduleFixture = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        TypeOrmModule.forRoot(createTypeOrmTestOptions()),
        TypeOrmModule.forFeature([Promotion, PromotionUsage, Product, Customer, Order, Store]),
      ],
      providers: [PromotionsService],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    dataSource = moduleFixture.get(DataSource);
    promotionsService = moduleFixture.get(PromotionsService);
    promotionRepo = moduleFixture.get(getRepositoryToken(Promotion));

    const admin = await createTestUser(dataSource, seedContext, {
      suffix: 'admin',
      role: UserRole.ADMIN,
    });
    const vendor = await createTestUser(dataSource, seedContext, {
      suffix: 'vendor',
      role: UserRole.VENDOR,
    });
    const store = await createTestStore(dataSource, seedContext, {
      suffix: 'store',
      ownerId: vendor.id,
      status: StoreStatus.APPROVED,
      approvedBy: admin.id,
    });
    storeId = store.id;
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      if (trackedPromotionIds.length) {
        await promotionRepo.delete(trackedPromotionIds);
      }
      await cleanupSeedRun(dataSource, seedContext);
    }
    if (app) {
      await app.close();
    }
  });

  const itWhenPostgres = (name: string, fn: () => Promise<void>) => {
    it(name, async () => {
      if (!postgresAvailable) {
        console.warn('Skipping: PostgreSQL not available for promotion-hidden-codes e2e');
        return;
      }
      await fn();
    });
  };

  itWhenPostgres('HC-071/072: findActive / findActiveForStore omit hidden promos', async () => {
    const suffix = `${Date.now()}`.slice(-6);
    const visible = await promotionsService.create(
      {
        code: `VIS${suffix}`,
        name: 'Visible',
        type: PromotionType.PERCENTAGE,
        discountValue: 10,
        showInPromotionList: true,
      },
      PromotionScope.PLATFORM,
    );
    const hidden = await promotionsService.create(
      {
        code: `HID${suffix}`,
        name: 'Hidden',
        type: PromotionType.PERCENTAGE,
        discountValue: 10,
        showInPromotionList: false,
      },
      PromotionScope.PLATFORM,
    );
    const hiddenStore = await promotionsService.create(
      {
        code: `SHD${suffix}`,
        name: 'Hidden Store',
        type: PromotionType.PERCENTAGE,
        discountValue: 10,
        showInPromotionList: false,
      },
      PromotionScope.STORE,
      storeId,
    );
    trackedPromotionIds.push(visible.id, hidden.id, hiddenStore.id);

    const platformActive = await promotionsService.findActive();
    const codes = platformActive.map((p) => p.code);
    expect(codes).toContain(visible.code);
    expect(codes).not.toContain(hidden.code);

    const storeActive = await promotionsService.findActiveForStore(storeId);
    const storeCodes = storeActive.map((p) => p.code);
    expect(storeCodes).not.toContain(hiddenStore.code);
  });

  itWhenPostgres('HC-074: validateCode resolves hidden platform promo', async () => {
    const suffix = `${Date.now()}`.slice(-6);
    const hidden = await promotionsService.create(
      {
        code: `SEC${suffix}`,
        name: 'Secret',
        type: PromotionType.PERCENTAGE,
        discountValue: 15,
        showInPromotionList: false,
      },
      PromotionScope.PLATFORM,
    );
    trackedPromotionIds.push(hidden.id);

    const result = await promotionsService.validateCode(hidden.code, 1000);
    expect(result.promotion.code).toBe(hidden.code);
    expect(result.discountAmount).toBeGreaterThan(0);
  });
});
