import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ProductsService } from './products.service';
import { ProductListingKind, ProductStatus } from '../../database/entities/product.entity';
import { StoreStatus } from '../../database/entities/store.entity';
import { VariantRemovalDisposition } from './variant-removal.types';

describe('ProductsService', () => {
  let service: ProductsService;
  let productRepository: {
    findOne: jest.Mock;
    findOneOrFail: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    createQueryBuilder: jest.Mock;
    softDelete: jest.Mock;
  };
  let variantRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    softDelete: jest.Mock;
  };
  let imageRepository: {
    find: jest.Mock;
    findOne: jest.Mock;
    findOneOrFail: jest.Mock;
    createQueryBuilder: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    softDelete: jest.Mock;
    delete: jest.Mock;
    manager: {
      transaction: jest.Mock;
    };
  };
  let storageService: {
    importImageFromUrl: jest.Mock;
  };
  let orderItemRepository: {
    find: jest.Mock;
  };
  let cartItemRepository: {
    find: jest.Mock;
    delete: jest.Mock;
  };
  let storesService: {
    assertActorStoreAccess: jest.Mock;
    assertStoreSalesWriteIfVendor: jest.Mock;
    userHasStoreAccess: jest.Mock;
    resolveDefaultStoreId: jest.Mock;
    isStoreSuspended: jest.Mock;
  };
  let taxonomyService: {
    getApprovedCategory: jest.Mock;
    getApprovedTags: jest.Mock;
    getApprovedCategoryByName: jest.Mock;
    getApprovedTagsByNames: jest.Mock;
    getApprovedPetTypeByName: jest.Mock;
    getApprovedBrandByName: jest.Mock;
    getApprovedPetType: jest.Mock;
    getApprovedBrand: jest.Mock;
    resolveApprovedCategoryFilter: jest.Mock;
    resolveApprovedTagFilter: jest.Mock;
  };
  let shippingOptionsService: {
    hasShippingOptions: jest.Mock;
    countByStore: jest.Mock;
  };

  const product = {
    id: 'prod-1',
    storeId: 'store-1',
    name: 'Dog Food',
    slug: 'dog-food',
    status: ProductStatus.DRAFT,
  };

  beforeEach(() => {
    productRepository = {
      findOne: jest.fn(),
      findOneOrFail: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data: Record<string, unknown>) => data),
      save: jest.fn((data: Record<string, unknown>) => {
        const saved = { ...data, id: (data.id as string | undefined) ?? 'prod-1' };
        productRepository.findOne.mockResolvedValue(saved);
        return Promise.resolve(saved);
      }),
      createQueryBuilder: jest.fn(),
      softDelete: jest.fn(),
    };
    variantRepository = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data: Record<string, unknown>) => data),
      save: jest.fn((data: Record<string, unknown>) => Promise.resolve({ ...data, id: 'var-1' })),
      softDelete: jest.fn(),
    };
    imageRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      findOneOrFail: jest.fn((opts: { where: { id: string } }) =>
        Promise.resolve({ id: opts.where.id }),
      ),
      create: jest.fn((data: Record<string, unknown>) => data),
      save: jest.fn((data: Record<string, unknown>) => Promise.resolve({ ...data, id: 'img-1' })),
      softDelete: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(() => ({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue(undefined),
      })),
      manager: {
        transaction: jest.fn(async (cb: (manager: Record<string, unknown>) => Promise<void>) => {
          const manager = {
            delete: jest.fn().mockResolvedValue(undefined),
            create: jest.fn((_entity: unknown, data: Record<string, unknown>) => data),
            save: jest.fn((data: Record<string, unknown>) =>
              Promise.resolve({ ...data, id: 'img-1' }),
            ),
          };
          await cb(manager);
          return undefined;
        }),
      },
    };
    storageService = {
      importImageFromUrl: jest.fn().mockResolvedValue({
        url: 'https://cdn.example.com/products/stored.webp',
        key: 'products/stored.webp',
      }),
    };
    orderItemRepository = {
      find: jest.fn().mockResolvedValue([]),
    };
    cartItemRepository = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    storesService = {
      userHasStoreAccess: jest.fn((userId: string, storeId: string) =>
        Promise.resolve(userId === 'user-1' && storeId === 'store-1'),
      ),
      resolveDefaultStoreId: jest.fn(() => Promise.resolve('store-1')),
      isStoreSuspended: jest.fn(() => Promise.resolve(false)),
      assertActorStoreAccess: jest.fn(),
      assertStoreSalesWriteIfVendor: jest.fn().mockResolvedValue(undefined),
    };
    storesService.assertActorStoreAccess.mockImplementation(
      async (
        role: string | undefined,
        userId: string,
        storeId: string,
        options?: { requireActive?: boolean },
      ) => {
        if (role === 'admin') {
          return storeId;
        }
        const hasAccess = await storesService.userHasStoreAccess(userId, storeId);
        if (!hasAccess) {
          throw new ForbiddenException({
            code: 'STORE_ACCESS_DENIED',
            message: 'No access',
          });
        }
        if (options?.requireActive && (await storesService.isStoreSuspended(storeId))) {
          throw new ForbiddenException({
            code: 'STORE_SUSPENDED',
            message: 'Suspended',
          });
        }
        return storeId;
      },
    );
    taxonomyService = {
      getApprovedCategory: jest.fn(),
      getApprovedTags: jest.fn(() => Promise.resolve([])),
      getApprovedCategoryByName: jest.fn(),
      getApprovedTagsByNames: jest.fn(() => Promise.resolve([])),
      getApprovedPetTypeByName: jest.fn(),
      getApprovedBrandByName: jest.fn(),
      getApprovedPetType: jest.fn(),
      getApprovedBrand: jest.fn(),
      resolveApprovedCategoryFilter: jest.fn(() => Promise.resolve(null)),
      resolveApprovedTagFilter: jest.fn(() => Promise.resolve(null)),
    };
    shippingOptionsService = {
      hasShippingOptions: jest.fn(() => Promise.resolve(true)),
      countByStore: jest.fn(() => Promise.resolve(1)),
    };

    service = new ProductsService(
      productRepository as never,
      variantRepository as never,
      imageRepository as never,
      orderItemRepository as never,
      cartItemRepository as never,
      storesService as never,
      taxonomyService as never,
      shippingOptionsService as never,
      storageService as never,
    );
  });

  it('creates product with generated slug', async () => {
    productRepository.findOne.mockResolvedValue(null);

    const result = await service.create('user-1', 'store-1', {
      name: 'Dog Food',
      basePrice: 299,
    });

    expect(result.slug).toBe('dog-food');
    expect(result.storeId).toBe('store-1');
  });

  it('throws when product not found', async () => {
    productRepository.findOne.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
  });

  it('forbids update from another store', async () => {
    productRepository.findOne.mockResolvedValue(product);

    await expect(service.update('prod-1', 'user-other', { name: 'Hacked' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('updates own product', async () => {
    productRepository.findOne.mockResolvedValue({ ...product, basePrice: 299 });

    const result = await service.update('prod-1', 'user-1', {
      name: 'Premium Dog Food',
    });

    expect(result.name).toBe('Premium Dog Food');
  });

  it('syncs categoryRelation when categoryId changes on a loaded product', async () => {
    const oldCategory = { id: 'cat-old', name: 'Old Category' };
    const newCategory = { id: 'cat-new', name: 'New Category' };
    productRepository.findOne.mockResolvedValue({
      ...product,
      categoryId: 'cat-old',
      categoryRelation: oldCategory,
    });
    taxonomyService.getApprovedCategory.mockResolvedValue(newCategory);

    await service.update('prod-1', 'user-1', { categoryId: 'cat-new' });

    expect(productRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: 'cat-new',
        categoryRelation: newCategory,
        category: 'New Category',
      }),
    );
  });

  it('preserves status when update omits status (undefined)', async () => {
    productRepository.findOne.mockResolvedValue({ ...product, status: ProductStatus.DRAFT });
    productRepository.save.mockImplementation((p: Record<string, unknown>) => p);

    const result = await service.update('prod-1', 'user-1', {
      name: 'Premium Dog Food',
      status: undefined,
    });

    expect(result.name).toBe('Premium Dog Food');
    expect(result.status).toBe(ProductStatus.DRAFT);
  });

  it('forbids updating a product when its store is suspended, even for a vendor with valid store access', async () => {
    productRepository.findOne.mockResolvedValue({ ...product });
    storesService.isStoreSuspended.mockResolvedValue(true);

    await expect(
      service.update('prod-1', 'user-1', { name: 'Hacked while suspended' }),
    ).rejects.toMatchObject({ response: { code: 'STORE_SUSPENDED' } });
  });

  it('allows admin to update a product while the store is suspended', async () => {
    productRepository.findOne.mockResolvedValue({ ...product });
    productRepository.save.mockImplementation((p: Record<string, unknown>) => p);
    storesService.isStoreSuspended.mockResolvedValue(true);

    const result = await service.update(
      'prod-1',
      'admin-1',
      { name: 'Admin edit while suspended' },
      'admin',
    );

    expect(result.name).toBe('Admin edit while suspended');
    expect(storesService.assertStoreSalesWriteIfVendor).toHaveBeenCalledWith(
      'admin',
      'admin-1',
      'store-1',
    );
    expect(storesService.assertActorStoreAccess).toHaveBeenCalledWith(
      'admin',
      'admin-1',
      'store-1',
      expect.objectContaining({ requireActive: false }),
    );
  });

  it('still allows read-only store resolution (resolveActiveStoreId) while the store is suspended', async () => {
    storesService.isStoreSuspended.mockResolvedValue(true);

    await expect(service.resolveActiveStoreId('user-1', 'store-1')).resolves.toBe('store-1');
  });

  it('forces draft status on create even when status is requested', async () => {
    productRepository.findOne.mockResolvedValue(null);

    await service.create('user-1', 'store-1', {
      name: 'Dog Food',
      basePrice: 299,
      status: ProductStatus.PUBLISHED,
    });

    expect(productRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: ProductStatus.DRAFT }),
    );
  });

  it('rejects publishing an incomplete product', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      name: '',
      images: [],
      variants: [],
      categoryId: null,
    });
    productRepository.save.mockImplementation((p: Record<string, unknown>) => p);

    await expect(
      service.update('prod-1', 'user-1', { status: ProductStatus.PUBLISHED }),
    ).rejects.toMatchObject({ response: { code: 'PRODUCT_NOT_PUBLISHABLE' } });
  });

  it('rejects publishing when store has no shipping options', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      basePrice: 299,
      categoryId: 'cat-1',
      petTypeId: 'pet-1',
      images: [{ id: 'img-1' }],
      variants: [{ id: 'var-1', stockQuantity: 5, priceAdjustment: 0 }],
    });
    shippingOptionsService.hasShippingOptions.mockResolvedValue(false);

    await expect(
      service.update('prod-1', 'user-1', { status: ProductStatus.PUBLISHED }),
    ).rejects.toMatchObject({ response: { code: 'PRODUCT_NOT_PUBLISHABLE' } });
  });

  it('allows publishing a complete product', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      basePrice: 299,
      categoryId: 'cat-1',
      petTypeId: 'pet-1',
      images: [{ id: 'img-1' }],
      variants: [{ id: 'var-1', stockQuantity: 5, priceAdjustment: 0 }],
    });
    productRepository.save.mockImplementation((p: Record<string, unknown>) => p);

    const result = await service.update('prod-1', 'user-1', {
      status: ProductStatus.PUBLISHED,
    });

    expect(result.status).toBe(ProductStatus.PUBLISHED);
  });

  it('hides non-published products from public findOne', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      status: ProductStatus.DRAFT,
    });

    await expect(service.findOnePublished('prod-1')).rejects.toThrow(NotFoundException);
  });

  it('hides published products from suspended stores on findOnePublished (AC-002)', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      status: ProductStatus.PUBLISHED,
      store: { id: 'store-1', status: StoreStatus.SUSPENDED },
    });

    await expect(service.findOnePublished('prod-1')).rejects.toMatchObject({
      response: { code: 'PRODUCT_NOT_FOUND' },
    });
  });

  it('returns published products from approved stores on findOnePublished', async () => {
    const published = {
      ...product,
      status: ProductStatus.PUBLISHED,
      store: { id: 'store-1', status: StoreStatus.APPROVED },
    };
    productRepository.findOne.mockResolvedValue(published);

    await expect(service.findOnePublished('prod-1')).resolves.toEqual(published);
  });

  it('hides published products from suspended stores on findBySlugPublished (AC-002)', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      status: ProductStatus.PUBLISHED,
      store: { id: 'store-1', status: StoreStatus.SUSPENDED },
    });

    await expect(service.findBySlugPublished('store-1', 'dog-food')).rejects.toMatchObject({
      response: { code: 'PRODUCT_NOT_FOUND' },
    });
  });

  function mockPathQueryBuilder(resolved: unknown) {
    const qb = {
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(resolved),
    };
    productRepository.createQueryBuilder.mockReturnValue(qb);
    return qb;
  }

  it('finds published product by composite path', async () => {
    const published = {
      ...product,
      status: ProductStatus.PUBLISHED,
      store: { id: 'store-1', status: StoreStatus.APPROVED, slug: 'sopet-pet-shop' },
    };
    const qb = mockPathQueryBuilder(published);

    const result = await service.findByPathPublished('dog-food-sopet-pet-shop');

    expect(result).toEqual(published);
    expect(qb.where).toHaveBeenCalledWith("product.slug || '-' || store.slug = :path", {
      path: 'dog-food-sopet-pet-shop',
    });
  });

  it('finds published product by Thai composite path', async () => {
    const published = {
      ...product,
      slug: 'อาหารสุนัข',
      status: ProductStatus.PUBLISHED,
      store: { id: 'store-1', status: StoreStatus.APPROVED, slug: 'sopet-pet-shop' },
    };
    mockPathQueryBuilder(published);

    await expect(service.findByPathPublished('อาหารสุนัข-sopet-pet-shop')).resolves.toEqual(
      published,
    );
  });

  it('returns not found for unknown product path', async () => {
    mockPathQueryBuilder(null);

    await expect(service.findByPathPublished('missing-store')).rejects.toMatchObject({
      response: { code: 'PRODUCT_NOT_FOUND' },
    });
  });

  it('hides published products from suspended stores on findByPathPublished', async () => {
    mockPathQueryBuilder({
      ...product,
      status: ProductStatus.PUBLISHED,
      store: { id: 'store-1', status: StoreStatus.SUSPENDED, slug: 'sopet-pet-shop' },
    });

    await expect(service.findByPathPublished('dog-food-sopet-pet-shop')).rejects.toMatchObject({
      response: { code: 'PRODUCT_NOT_FOUND' },
    });
  });

  it('hides unpublished products on findByPathPublished', async () => {
    mockPathQueryBuilder({
      ...product,
      status: ProductStatus.DRAFT,
      store: { id: 'store-1', status: StoreStatus.APPROVED, slug: 'sopet-pet-shop' },
    });

    await expect(service.findByPathPublished('dog-food-sopet-pet-shop')).rejects.toMatchObject({
      response: { code: 'PRODUCT_NOT_FOUND' },
    });
  });

  it('filters suspended-store products from findPublishedByIds (AC-001)', async () => {
    productRepository.find.mockResolvedValue([
      {
        id: 'prod-approved',
        status: ProductStatus.PUBLISHED,
        store: { id: 'store-a', status: StoreStatus.APPROVED },
      },
      {
        id: 'prod-suspended',
        status: ProductStatus.PUBLISHED,
        store: { id: 'store-s', status: StoreStatus.SUSPENDED },
      },
    ]);

    const result = await service.findPublishedByIds(['prod-suspended', 'prod-approved']);

    expect(result.map((p) => p.id)).toEqual(['prod-approved']);
  });

  it('publish sets status when checklist passes', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      basePrice: 299,
      categoryId: 'cat-1',
      petTypeId: 'pet-1',
      images: [{ id: 'img-1' }],
      variants: [{ id: 'var-1', stockQuantity: 5, priceAdjustment: 0 }],
    });
    productRepository.save.mockImplementation((p: Record<string, unknown>) => p);

    const result = await service.publish('prod-1', 'user-1');
    expect(result.status).toBe(ProductStatus.PUBLISHED);
  });

  describe('publishMany', () => {
    const publishableProduct = {
      ...product,
      basePrice: 299,
      categoryId: 'cat-1',
      petTypeId: 'pet-1',
      images: [{ id: 'img-1' }],
      variants: [{ id: 'var-1', stockQuantity: 5, priceAdjustment: 0 }],
    };

    function mockPublishManyQueryBuilders(publishableIds: string[]) {
      const checklistQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(publishableIds.map((id) => ({ id }))),
      };
      const execute = jest.fn().mockResolvedValue({ affected: publishableIds.length });
      const where = jest.fn().mockReturnValue({ execute });
      const set = jest.fn().mockReturnValue({ where });
      const update = jest.fn().mockReturnValue({ set });
      const updateQb = { update };

      productRepository.createQueryBuilder.mockImplementation((alias?: string) => {
        if (alias === 'product') {
          return checklistQb;
        }
        return updateQb;
      });

      return { checklistQb, update, set, where, execute };
    }

    it('rejects an empty id list', async () => {
      await expect(service.publishMany([], 'user-1')).rejects.toMatchObject({
        response: { code: 'BATCH_PUBLISH_EMPTY' },
      });
    });

    it('rejects more than 50 ids', async () => {
      const ids = Array.from({ length: 51 }, (_, i) => `prod-${i}`);
      await expect(service.publishMany(ids, 'user-1')).rejects.toMatchObject({
        response: { code: 'BATCH_PUBLISH_TOO_MANY' },
      });
    });

    it('publishes all eligible products via status-only UPDATE', async () => {
      productRepository.find.mockResolvedValue([
        { ...publishableProduct, id: 'prod-1' },
        { ...publishableProduct, id: 'prod-2', name: 'Cat Food', slug: 'cat-food' },
      ]);
      const qb = mockPublishManyQueryBuilders(['prod-1', 'prod-2']);

      const result = await service.publishMany(['prod-1', 'prod-2'], 'user-1');

      expect(result).toEqual({
        publishedCount: 2,
        failedCount: 0,
        publishedIds: ['prod-1', 'prod-2'],
        failures: [],
      });
      expect(productRepository.save).not.toHaveBeenCalled();
      expect(qb.update).toHaveBeenCalledWith(expect.anything());
      expect(qb.set).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ProductStatus.PUBLISHED,
        }),
      );
      expect(qb.where).toHaveBeenCalledWith('id IN (:...ids)', {
        ids: ['prod-1', 'prod-2'],
      });
    });

    it('returns partial success when some products are not publishable', async () => {
      const incomplete = {
        ...product,
        id: 'prod-2',
        name: '',
        images: [],
        variants: [],
        categoryId: null,
        petTypeId: null,
        basePrice: 0,
      };
      productRepository.find
        .mockResolvedValueOnce([{ ...publishableProduct, id: 'prod-1' }, incomplete])
        .mockResolvedValueOnce([incomplete]);
      mockPublishManyQueryBuilders(['prod-1']);

      const result = await service.publishMany(['prod-1', 'prod-2'], 'user-1');

      expect(result.publishedCount).toBe(1);
      expect(result.publishedIds).toEqual(['prod-1']);
      expect(result.failedCount).toBe(1);
      expect(result.failures).toEqual([
        expect.objectContaining({
          productId: 'prod-2',
          code: 'PRODUCT_NOT_PUBLISHABLE',
        }),
      ]);
    });

    it('treats already-published products as success (idempotent)', async () => {
      productRepository.find.mockResolvedValue([
        { ...publishableProduct, id: 'prod-1', status: ProductStatus.PUBLISHED },
      ]);

      const result = await service.publishMany(['prod-1'], 'user-1');

      expect(result).toEqual({
        publishedCount: 1,
        failedCount: 0,
        publishedIds: ['prod-1'],
        failures: [],
      });
      expect(productRepository.save).not.toHaveBeenCalled();
      expect(productRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('marks unknown ids as PRODUCT_NOT_FOUND without failing the batch', async () => {
      productRepository.find.mockResolvedValue([{ ...publishableProduct, id: 'prod-1' }]);
      mockPublishManyQueryBuilders(['prod-1']);

      const result = await service.publishMany(['prod-1', 'missing'], 'user-1');

      expect(result.publishedIds).toEqual(['prod-1']);
      expect(result.failures).toEqual([
        expect.objectContaining({
          productId: 'missing',
          code: 'PRODUCT_NOT_FOUND',
        }),
      ]);
    });

    it('rejects the whole batch when the vendor lacks store access', async () => {
      productRepository.find.mockResolvedValue([{ ...publishableProduct, id: 'prod-1' }]);
      storesService.userHasStoreAccess.mockResolvedValue(false);

      await expect(service.publishMany(['prod-1'], 'user-1')).rejects.toThrow(ForbiddenException);
    });

    it('bulk-enqueues embeddings after status update without awaiting Redis', async () => {
      const enqueueProductEmbeddings = jest.fn().mockResolvedValue(undefined);
      const serviceWithQueue = new ProductsService(
        productRepository as never,
        variantRepository as never,
        imageRepository as never,
        orderItemRepository as never,
        cartItemRepository as never,
        storesService as never,
        taxonomyService as never,
        shippingOptionsService as never,
        storageService as never,
        undefined,
        undefined,
        { enqueueProductEmbeddings, enqueueProductEmbedding: jest.fn() } as never,
      );

      productRepository.find.mockResolvedValue([
        { ...publishableProduct, id: 'prod-1' },
        { ...publishableProduct, id: 'prod-2', name: 'Cat Food', slug: 'cat-food' },
      ]);
      mockPublishManyQueryBuilders(['prod-1', 'prod-2']);

      await serviceWithQueue.publishMany(['prod-1', 'prod-2'], 'user-1');
      await Promise.resolve();

      expect(enqueueProductEmbeddings).toHaveBeenCalledWith(['prod-1', 'prod-2']);
    });
  });

  describe('findPublishableIdsForVendor', () => {
    function mockIdsQueryBuilders(opts: { count: number; idRows: Array<{ id: string }> }) {
      const countQb = {
        select: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ cnt: String(opts.count) }),
      };
      const idQb = {
        select: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(opts.idRows),
      };
      const baseQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        clone: jest.fn().mockReturnValueOnce(countQb).mockReturnValueOnce(idQb),
      };
      productRepository.createQueryBuilder.mockReturnValue(baseQb);
      return { baseQb, idQb };
    }

    it('returns publishable ids without hydrating products', async () => {
      mockIdsQueryBuilders({
        count: 2,
        idRows: [{ id: 'prod-1' }, { id: 'prod-2' }],
      });

      const result = await service.findPublishableIdsForVendor('store-1');

      expect(result).toEqual({ ids: ['prod-1', 'prod-2'], total: 2 });
      expect(productRepository.find).not.toHaveBeenCalled();
    });

    it('returns empty when the store has no shipping options', async () => {
      shippingOptionsService.hasShippingOptions.mockResolvedValue(false);

      const result = await service.findPublishableIdsForVendor('store-1');

      expect(result).toEqual({ ids: [], total: 0 });
      expect(productRepository.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('findPublishableForVendor', () => {
    const publishableProduct = {
      ...product,
      basePrice: 299,
      categoryId: 'cat-1',
      petTypeId: 'pet-1',
      images: [{ id: 'img-1' }],
      variants: [{ id: 'var-1', stockQuantity: 5, priceAdjustment: 0 }],
    };

    function mockPublishableQueryBuilders(opts: {
      count: number;
      idRows: Array<{ id: string }>;
      items: Record<string, unknown>[];
    }) {
      const countQb = {
        select: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ cnt: String(opts.count) }),
      };
      const idQb = {
        select: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        offset: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(opts.idRows),
      };
      const baseQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        clone: jest.fn().mockReturnValueOnce(countQb).mockReturnValueOnce(idQb),
      };
      productRepository.createQueryBuilder.mockReturnValue(baseQb);
      productRepository.find.mockResolvedValue(opts.items);
      return { baseQb, countQb, idQb };
    }

    it('returns only unpublished products that pass the checklist via SQL pagination', async () => {
      mockPublishableQueryBuilders({
        count: 1,
        idRows: [{ id: 'prod-ok' }],
        items: [{ ...publishableProduct, id: 'prod-ok' }],
      });

      const result = await service.findPublishableForVendor('store-1', {
        page: 1,
        limit: 20,
      });

      expect(result.items.map((p) => p.id)).toEqual(['prod-ok']);
      expect(result.pagination.total).toBe(1);
      expect(productRepository.createQueryBuilder).toHaveBeenCalledWith('product');
    });

    it('applies LIMIT/OFFSET in SQL and preserves id order', async () => {
      const { idQb } = mockPublishableQueryBuilders({
        count: 2,
        idRows: [{ id: 'prod-2' }],
        items: [
          { ...publishableProduct, id: 'prod-1' },
          { ...publishableProduct, id: 'prod-2', name: 'Second' },
        ],
      });

      const result = await service.findPublishableForVendor('store-1', {
        page: 2,
        limit: 1,
      });

      expect(idQb.offset).toHaveBeenCalledWith(1);
      expect(idQb.limit).toHaveBeenCalledWith(1);
      expect(result.items.map((p) => p.id)).toEqual(['prod-2']);
      expect(result.pagination.total).toBe(2);
      expect(result.pagination.totalPages).toBe(2);
    });

    it('applies search filter on the publishable query', async () => {
      const { baseQb } = mockPublishableQueryBuilders({
        count: 1,
        idRows: [{ id: 'prod-ok' }],
        items: [{ ...publishableProduct, id: 'prod-ok' }],
      });

      await service.findPublishableForVendor('store-1', {
        search: 'dog',
        page: 1,
        limit: 10,
      });

      expect(baseQb.andWhere).toHaveBeenCalledWith(
        'product.name ILIKE :search',
        expect.objectContaining({ search: '%dog%' }),
      );
    });

    it('returns empty when the store has no shipping options', async () => {
      shippingOptionsService.hasShippingOptions.mockResolvedValue(false);

      const result = await service.findPublishableForVendor('store-1', {
        page: 1,
        limit: 20,
      });

      expect(result.items).toEqual([]);
      expect(result.pagination.total).toBe(0);
      expect(productRepository.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  it('rejects duplicate SKU when adding variant', async () => {
    productRepository.findOne.mockResolvedValue(product);
    variantRepository.findOne.mockResolvedValue({ id: 'existing', sku: 'SKU-1' });

    await expect(
      service.addVariant('prod-1', 'user-1', {
        name: 'Default',
        sku: 'SKU-1',
        priceModifier: 100,
        stockQuantity: 5,
      }),
    ).rejects.toMatchObject({ response: { code: 'SKU_EXISTS' } });
  });

  // iss-0079 — product price updates cannot persist 0 or a negative sell price.
  // Compare-at is not a sell price and stays allowed.
  it('rejects updating a product sell price to 0 or below', async () => {
    productRepository.findOne.mockResolvedValue({ ...product, basePrice: 299 });

    await expect(service.update('prod-1', 'user-1', { basePrice: 0 })).rejects.toMatchObject({
      response: { code: 'INVALID_PRICE' },
    });
    await expect(service.update('prod-1', 'user-1', { basePrice: -5 })).rejects.toMatchObject({
      response: { code: 'INVALID_PRICE' },
    });
    expect(productRepository.save).not.toHaveBeenCalled();
  });

  it('still saves a compare-at price without changing a positive sell price', async () => {
    productRepository.findOne.mockResolvedValue({
      ...product,
      basePrice: 299,
      compareAtPrice: null,
    });

    await service.update('prod-1', 'user-1', { compareAtPrice: 399 });

    expect(productRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ compareAtPrice: 399, basePrice: 299 }),
    );
  });

  it('adds variant to own product', async () => {
    productRepository.findOne.mockResolvedValue(product);
    variantRepository.findOne.mockResolvedValue(null);

    const variant = await service.addVariant('prod-1', 'user-1', {
      name: 'New Variant',
      sku: 'SKU-NEW',
      priceModifier: 150,
      stockQuantity: 10,
    });

    expect(variant.id).toBe('var-1');
    expect(variantRepository.save).toHaveBeenCalled();
  });

  // iss-0079 — variant create rejects an effective sell price of 0, and still
  // allows a 0 adjustment on top of a positive base price.
  it('rejects adding a variant whose sell price is 0', async () => {
    productRepository.findOne.mockResolvedValue({ ...product, basePrice: 0 });

    await expect(
      service.addVariant('prod-1', 'user-1', {
        name: 'Free',
        sku: 'SKU-FREE',
        priceModifier: 0,
        stockQuantity: 1,
      }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_PRICE' } });
    expect(variantRepository.save).not.toHaveBeenCalled();
  });

  it('allows a zero price adjustment when the base price stays positive', async () => {
    productRepository.findOne.mockResolvedValue({ ...product, basePrice: 120 });
    variantRepository.findOne.mockResolvedValue(null);

    await service.addVariant('prod-1', 'user-1', {
      name: 'Same price',
      sku: 'SKU-SAME',
      priceModifier: 0,
      stockQuantity: 1,
    });

    expect(variantRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ priceAdjustment: 0 }),
    );
  });

  it('finds product by slug', async () => {
    productRepository.findOne.mockResolvedValue(product);

    const result = await service.findBySlug('store-1', 'dog-food');
    expect(result.slug).toBe('dog-food');
  });

  it('soft deletes own product', async () => {
    productRepository.findOne.mockResolvedValue(product);

    await service.remove('prod-1', 'user-1');

    expect(productRepository.softDelete).toHaveBeenCalledWith('prod-1');
  });

  it('lists products with pagination', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ id: 'prod-1' }]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '1' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);
    productRepository.find.mockResolvedValue([product]);

    const result = await service.findAll({ page: 1, limit: 10 });

    expect(result.items).toHaveLength(1);
    expect(result.pagination.total).toBe(1);
    expect(productRepository.find).toHaveBeenCalled();
  });

  it('excludes special products from browse listings without search', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '0' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);

    await service.findAll({ page: 1, limit: 10 });

    expect(idQb.andWhere).toHaveBeenCalledWith('product.listingKind = :normalListingKind', {
      normalListingKind: ProductListingKind.NORMAL,
    });
  });

  it('includes special products in browse listings when includeSpecial is true', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '0' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);

    await service.findAll({ page: 1, limit: 10, includeSpecial: true });

    expect(idQb.andWhere).not.toHaveBeenCalledWith('product.listingKind = :normalListingKind', {
      normalListingKind: ProductListingKind.NORMAL,
    });
  });

  it('filters to normal products when listingKind NORMAL is explicitly requested', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '0' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);

    await service.findAll({ page: 1, limit: 10, listingKind: ProductListingKind.NORMAL });

    expect(idQb.andWhere).toHaveBeenCalledWith('product.listingKind = :listingKind', {
      listingKind: ProductListingKind.NORMAL,
    });
  });

  it('includes special products when search is provided', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '0' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);

    await service.findAll({ page: 1, limit: 10, search: 'regulated' });

    expect(idQb.andWhere).not.toHaveBeenCalledWith('product.listingKind = :normalListingKind', {
      normalListingKind: ProductListingKind.NORMAL,
    });
  });

  it('includes special products in vendor allStatuses listings', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '0' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);

    await service.findAll({ page: 1, limit: 10, allStatuses: true, storeId: 'store-1' });

    expect(idQb.andWhere).not.toHaveBeenCalledWith('product.listingKind = :normalListingKind', {
      normalListingKind: ProductListingKind.NORMAL,
    });
  });

  it('sorts price by the discounted payable price instead of basePrice', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ id: 'prod-1' }]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '1' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);
    productRepository.find.mockResolvedValue([product]);

    await service.findAll({
      sortBy: 'basePrice',
      sortOrder: 'ASC',
      page: 1,
      limit: 10,
    });

    expect(idQb.addSelect).toHaveBeenCalledWith(
      expect.stringContaining('sale_campaign_items') as string,
      'payable_price_sort',
    );
    expect(idQb.addSelect).toHaveBeenCalledWith(
      expect.stringContaining('discount_percent') as string,
      'payable_price_sort',
    );
    expect(idQb.orderBy).toHaveBeenCalledWith('payable_price_sort', 'ASC');
    expect(idQb.orderBy).not.toHaveBeenCalledWith('product.basePrice', 'ASC');
  });

  it('preserves relevance sort select columns in phase A id query', async () => {
    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ id: 'prod-1' }]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '1' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);
    productRepository.find.mockResolvedValue([product]);

    await service.findAll({
      search: 'dog food',
      sortBy: 'relevance',
      sortOrder: 'DESC',
      page: 1,
      limit: 10,
    });

    expect(idQb.select).toHaveBeenCalledTimes(1);
    expect(idQb.select).toHaveBeenCalledWith('product.id', 'id');
    expect(idQb.addSelect).toHaveBeenCalledWith(
      'CASE WHEN product.name ILIKE :relevancePrefix THEN 0 WHEN product.name ILIKE :relevanceContains THEN 1 ELSE 2 END',
      'relevance_rank',
    );
    expect(idQb.addSelect).toHaveBeenCalledWith('product.createdAt', 'product_created_at');
    expect(idQb.distinct).not.toHaveBeenCalled();
  });

  it('short-circuits to empty listing when category filter is unresolvable', async () => {
    taxonomyService.resolveApprovedCategoryFilter.mockResolvedValue(null);

    const result = await service.findAll({
      category: 'nonexistent-slug',
      page: 1,
      limit: 10,
    });

    expect(result.items).toEqual([]);
    expect(result.pagination.total).toBe(0);
    expect(productRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('short-circuits to empty listing when tag filter is unresolvable', async () => {
    taxonomyService.resolveApprovedTagFilter.mockResolvedValue(null);

    const result = await service.findAll({
      tag: '00000000-0000-0000-0000-000000000000',
      page: 1,
      limit: 10,
    });

    expect(result.items).toEqual([]);
    expect(result.pagination.total).toBe(0);
    expect(productRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('applies resolved categoryId and approved-store join in legacy listing filters', async () => {
    taxonomyService.resolveApprovedCategoryFilter.mockResolvedValue({
      id: 'cat-resolved',
      slug: 'dog-food',
      name: 'Dog Food',
    });

    const idQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const countQb = {
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '0' }),
    };
    productRepository.createQueryBuilder.mockReturnValueOnce(idQb).mockReturnValueOnce(countQb);

    await service.findAll({
      category: 'dog-food',
      status: ProductStatus.PUBLISHED,
      page: 1,
      limit: 10,
    });

    expect(taxonomyService.resolveApprovedCategoryFilter).toHaveBeenCalledWith('dog-food');
    expect(idQb.innerJoin).toHaveBeenCalledWith('product.store', 'store');
    expect(idQb.andWhere).toHaveBeenCalledWith('store.status = :approvedStoreStatus', {
      approvedStoreStatus: 'approved',
    });
    expect(idQb.andWhere).toHaveBeenCalledWith('product.categoryId = :categoryId', {
      categoryId: 'cat-resolved',
    });
  });

  // iss-0079 — updating a variant must not persist an effective sell price of 0.
  it('rejects a variant update that would make the sell price 0', async () => {
    variantRepository.findOne.mockResolvedValue({
      id: 'var-1',
      product: { storeId: 'store-1', basePrice: 0 },
      stockQuantity: 5,
      priceAdjustment: 0,
    });

    await expect(
      service.updateVariant('var-1', 'user-1', { priceModifier: 0 }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_PRICE' } });
    expect(variantRepository.save).not.toHaveBeenCalled();
  });

  it('allows a variant compare-at update while the sell price stays positive', async () => {
    const variant = {
      id: 'var-1',
      product: { storeId: 'store-1', basePrice: 180 },
      stockQuantity: 5,
      priceAdjustment: 0,
      compareAtPrice: null,
    };
    variantRepository.findOne.mockResolvedValue(variant);
    variantRepository.save.mockImplementation((v: Record<string, unknown>) => v);

    const result = await service.updateVariant('var-1', 'user-1', { compareAtPrice: 220 });

    expect(result.compareAtPrice).toBe(220);
    expect(result.priceAdjustment).toBe(0);
  });

  it('updates variant for own product', async () => {
    const variant = {
      id: 'var-1',
      product: { storeId: 'store-1' },
      stockQuantity: 5,
    };
    variantRepository.findOne.mockResolvedValue(variant);
    variantRepository.save.mockImplementation((v: Record<string, unknown>) => v);

    const result = await service.updateVariant('var-1', 'user-1', {
      stockQuantity: 10,
    });
    expect(result.stockQuantity).toBe(10);
  });

  it('rejects variant update from another store', async () => {
    variantRepository.findOne.mockResolvedValue({
      id: 'var-1',
      product: { storeId: 'store-other' },
    });

    await expect(service.updateVariant('var-1', 'user-1', { priceModifier: 120 })).rejects.toThrow(
      ForbiddenException,
    );
  });

  describe('public API product / variant updates', () => {
    it('findOneInStore returns product when store matches', async () => {
      productRepository.findOne.mockResolvedValue({
        ...product,
        storeId: 'store-1',
        variants: [],
      });

      const result = await service.findOneInStore('prod-1', 'store-1');
      expect(result.id).toBe('prod-1');
    });

    it('findOneInStore returns 404 when product is in another store', async () => {
      productRepository.findOne.mockResolvedValue({
        ...product,
        storeId: 'store-other',
        variants: [],
      });

      await expect(service.findOneInStore('prod-1', 'store-1')).rejects.toThrow(NotFoundException);
    });

    it('findAllForPublicApi lists store products with allStatuses and skips smart search', async () => {
      const findAllSpy = jest.spyOn(service, 'findAll').mockResolvedValue({
        items: [product as never],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      });

      await service.findAllForPublicApi('store-1', {
        page: 2,
        limit: 50,
        status: ProductStatus.DRAFT,
        search: 'แมว',
      });

      expect(findAllSpy).toHaveBeenCalledWith(
        {
          storeId: 'store-1',
          page: 2,
          limit: 50,
          status: ProductStatus.DRAFT,
          search: 'แมว',
          allStatuses: true,
        },
        { skipSmartSearch: true },
      );
      findAllSpy.mockRestore();
    });

    it('updateProductForPublicApi resolves taxonomy names and updates', async () => {
      productRepository.findOne.mockResolvedValue({
        ...product,
        storeId: 'store-1',
        status: ProductStatus.DRAFT,
        variants: [],
      });
      taxonomyService.getApprovedCategoryByName.mockResolvedValue({
        id: 'cat-1',
        name: 'อาหารแมว',
      });
      taxonomyService.getApprovedPetTypeByName.mockResolvedValue({ id: 'pet-1', name: 'แมว' });
      taxonomyService.getApprovedBrandByName.mockResolvedValue({ id: 'brand-1', name: 'RC' });
      taxonomyService.getApprovedCategory.mockResolvedValue({ id: 'cat-1', name: 'อาหารแมว' });
      taxonomyService.getApprovedPetType.mockResolvedValue({ id: 'pet-1', name: 'แมว' });
      taxonomyService.getApprovedBrand.mockResolvedValue({ id: 'brand-1', name: 'RC' });

      await service.updateProductForPublicApi('prod-1', 'store-1', 'user-1', {
        name: 'Updated',
        category: 'อาหารแมว',
        petType: 'แมว',
        brand: 'RC',
      });

      expect(taxonomyService.getApprovedCategoryByName).toHaveBeenCalledWith('อาหารแมว');
      expect(productRepository.save).toHaveBeenCalled();
    });

    it('updateProductForPublicApi rejects empty patch', async () => {
      await expect(
        service.updateProductForPublicApi('prod-1', 'store-1', 'user-1', {}),
      ).rejects.toThrow(BadRequestException);
    });

    it('updateProductForPublicApi replaces images from source URLs', async () => {
      productRepository.findOne.mockResolvedValue({
        ...product,
        storeId: 'store-1',
        status: ProductStatus.DRAFT,
        variants: [],
      });
      storageService.importImageFromUrl
        .mockResolvedValueOnce({
          url: 'https://cdn.example.com/products/a.webp',
          key: 'products/a.webp',
        })
        .mockResolvedValueOnce({
          url: 'https://cdn.example.com/products/b.webp',
          key: 'products/b.webp',
        });

      await service.updateProductForPublicApi('prod-1', 'store-1', 'user-1', {
        images: ['https://source.example.com/a.jpg', 'https://source.example.com/b.jpg'],
      });

      expect(storageService.importImageFromUrl).toHaveBeenCalledWith(
        'https://source.example.com/a.jpg',
        'products',
      );
      expect(storageService.importImageFromUrl).toHaveBeenCalledWith(
        'https://source.example.com/b.jpg',
        'products',
      );
      expect(imageRepository.manager.transaction).toHaveBeenCalled();
    });

    it('updateProductForPublicApi fails whole request when image import fails', async () => {
      productRepository.findOne.mockResolvedValue({
        ...product,
        storeId: 'store-1',
        status: ProductStatus.DRAFT,
        variants: [],
      });
      storageService.importImageFromUrl.mockRejectedValue(
        new BadRequestException({ code: 'INVALID_IMAGE_URL', message: 'bad' }),
      );

      await expect(
        service.updateProductForPublicApi('prod-1', 'store-1', 'user-1', {
          name: 'Updated',
          images: ['https://source.example.com/bad.jpg'],
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_IMAGE_URL' } });

      expect(productRepository.save).not.toHaveBeenCalled();
    });

    it('updateVariantStockPriceForPublicApi sets barcode without stock or price', async () => {
      const variant = {
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        barcode: null,
        product: { storeId: 'store-1', basePrice: 499 },
      };
      variantRepository.findOne.mockResolvedValue(variant);
      variantRepository.save.mockImplementation((v: Record<string, unknown>) => Promise.resolve(v));

      const result = await service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
        variantId: 'var-1',
        barcode: ' 8850123456789 ',
      });

      expect(result.barcode).toBe('8850123456789');
    });

    it('updateVariantStockPriceForPublicApi clears barcode when empty string sent', async () => {
      const variant = {
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        barcode: 'OLD',
        product: { storeId: 'store-1', basePrice: 499 },
      };
      variantRepository.findOne.mockResolvedValue(variant);
      variantRepository.save.mockImplementation((v: Record<string, unknown>) => Promise.resolve(v));

      const result = await service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
        variantId: 'var-1',
        barcode: '   ',
      });

      expect(result.barcode).toBeNull();
    });

    it('updateVariantStockPriceForPublicApi rejects barcode longer than 64 chars', async () => {
      variantRepository.findOne.mockResolvedValue({
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        product: { storeId: 'store-1', basePrice: 100 },
      });

      await expect(
        service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
          variantId: 'var-1',
          barcode: 'x'.repeat(65),
        }),
      ).rejects.toMatchObject({ response: { code: 'BARCODE_TOO_LONG' } });
    });

    it('updateVariantStockPriceForPublicApi sets compareAtPrice without stock or price', async () => {
      const variant = {
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        compareAtPrice: null,
        product: { storeId: 'store-1', basePrice: 499 },
      };
      variantRepository.findOne.mockResolvedValue(variant);
      variantRepository.save.mockImplementation((v: Record<string, unknown>) => Promise.resolve(v));

      const result = await service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
        variantId: 'var-1',
        compareAtPrice: 599,
      });

      expect(result.compareAtPrice).toBe(599);
    });

    it('updateVariantStockPriceForPublicApi clears compareAtPrice when null sent', async () => {
      const variant = {
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        compareAtPrice: 699,
        product: { storeId: 'store-1', basePrice: 499 },
      };
      variantRepository.findOne.mockResolvedValue(variant);
      variantRepository.save.mockImplementation((v: Record<string, unknown>) => Promise.resolve(v));

      const result = await service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
        variantId: 'var-1',
        compareAtPrice: null,
      });

      expect(result.compareAtPrice).toBeNull();
    });

    it('updateProductForPublicApi updates product-level compareAtPrice', async () => {
      productRepository.findOne.mockResolvedValue({
        ...product,
        storeId: 'store-1',
        status: ProductStatus.DRAFT,
        variants: [],
      });

      await service.updateProductForPublicApi('prod-1', 'store-1', 'user-1', {
        compareAtPrice: 799,
      });

      expect(productRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ compareAtPrice: 799 }),
      );
    });

    it('updateProductForPublicApi updates listingKind only', async () => {
      productRepository.findOne.mockResolvedValue({
        ...product,
        storeId: 'store-1',
        status: ProductStatus.DRAFT,
        variants: [],
      });

      await service.updateProductForPublicApi('prod-1', 'store-1', 'user-1', {
        listingKind: ProductListingKind.SPECIAL,
      });

      expect(productRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ listingKind: ProductListingKind.SPECIAL }),
      );
    });

    it('updateVariantStockPriceForPublicApi sets stock and absolute price', async () => {
      const variant = {
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        product: { storeId: 'store-1', basePrice: 499 },
      };
      variantRepository.findOne.mockResolvedValue(variant);
      variantRepository.save.mockImplementation((v: Record<string, unknown>) => Promise.resolve(v));

      const result = await service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
        variantId: 'var-1',
        productId: 'prod-1',
        stock: 20,
        price: 549,
      });

      expect(result.stockQuantity).toBe(20);
      expect(result.priceAdjustment).toBe(50);
    });

    // iss-0079 — public variant price updates reject 0, and still allow a positive
    // price below the previous base (the adjustment may be negative).
    it('rejects a public variant price of 0', async () => {
      variantRepository.findOne.mockResolvedValue({
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        product: { storeId: 'store-1', basePrice: 499 },
      });

      await expect(
        service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
          variantId: 'var-1',
          productId: 'prod-1',
          price: 0,
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_PRICE' } });
      expect(variantRepository.save).not.toHaveBeenCalled();
    });

    it('updateVariantStockPriceForPublicApi allows price below basePrice', async () => {
      const variant = {
        id: 'var-1',
        productId: 'prod-1',
        sku: 'SKU-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        product: { storeId: 'store-1', basePrice: 499 },
      };
      variantRepository.findOne.mockResolvedValue(variant);
      variantRepository.save.mockImplementation((v: Record<string, unknown>) => Promise.resolve(v));

      const result = await service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
        sku: 'SKU-1',
        price: 450,
      });

      expect(result.priceAdjustment).toBe(-49);
    });

    it('updateVariantStockPriceForPublicApi returns 404 for wrong store', async () => {
      variantRepository.findOne.mockResolvedValue({
        id: 'var-1',
        productId: 'prod-1',
        product: { storeId: 'store-other', basePrice: 100 },
      });

      await expect(
        service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
          variantId: 'var-1',
          stock: 1,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('updateVariantStockPriceForPublicApi returns 404 when productId mismatches', async () => {
      variantRepository.findOne.mockResolvedValue({
        id: 'var-1',
        productId: 'prod-other',
        product: { storeId: 'store-1', basePrice: 100 },
      });

      await expect(
        service.updateVariantStockPriceForPublicApi('store-1', 'user-1', {
          variantId: 'var-1',
          productId: 'prod-1',
          stock: 1,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  it('adds image to own product', async () => {
    productRepository.findOne.mockResolvedValue(product);

    const image = await service.addImage('prod-1', 'user-1', 'https://cdn/img.jpg', 1);

    expect(image.id).toBe('img-1');
    expect(imageRepository.save).toHaveBeenCalled();
  });

  it('removes variant from own product', async () => {
    variantRepository.findOne.mockResolvedValue({
      id: 'var-1',
      sku: 'SKU-1',
      product: { storeId: 'store-1' },
    });

    await service.removeVariant('var-1', 'user-1');

    expect(variantRepository.softDelete).toHaveBeenCalledWith('var-1');
  });

  describe('variant removal safety', () => {
    let keepVariant: {
      id: string;
      sku: string;
      stockQuantity: number;
      priceAdjustment: number;
      options: Record<string, string>;
      retiredAt: Date | null;
    };
    let removeVariant: {
      id: string;
      sku: string;
      stockQuantity: number;
      priceAdjustment: number;
      options: Record<string, string>;
      retiredAt: Date | null;
    };
    let productWithVariants: Record<string, unknown>;
    let keepOnlyPayload: Array<{
      id: string;
      sku: string;
      stockQuantity: number;
      attributes: Record<string, string>;
    }>;

    beforeEach(() => {
      keepVariant = {
        id: 'var-keep',
        sku: 'KEEP-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        options: { Size: '1kg' },
        retiredAt: null,
      };
      removeVariant = {
        id: 'var-remove',
        sku: 'REMOVE-1',
        stockQuantity: 3,
        priceAdjustment: 0,
        options: { Size: '2kg' },
        retiredAt: null,
      };
      productWithVariants = {
        ...product,
        basePrice: 100,
        variants: [keepVariant, removeVariant],
      };
      keepOnlyPayload = [
        {
          id: keepVariant.id,
          sku: keepVariant.sku,
          stockQuantity: 5,
          attributes: { Size: '1kg' },
        },
      ];
      productRepository.findOne.mockResolvedValue(productWithVariants);
      variantRepository.find.mockResolvedValue([keepVariant, removeVariant]);
      variantRepository.save.mockImplementation((data) => Promise.resolve(data));
    });

    it('soft-deletes unreferenced sync removals', async () => {
      await service.syncVariants('prod-1', 'user-1', keepOnlyPayload);

      expect(variantRepository.softDelete).toHaveBeenCalledWith('var-remove');
      expect(variantRepository.softDelete).toHaveBeenCalledTimes(1);
    });

    it('syncVariants persists optional barcode and allows duplicate barcodes across variants', async () => {
      const sharedBarcode = '8850999888777';
      keepOnlyPayload[0] = {
        ...keepOnlyPayload[0],
        barcode: sharedBarcode,
        price: 100,
      };
      removeVariant.barcode = sharedBarcode;

      await service.syncVariants('prod-1', 'user-1', [
        {
          id: keepVariant.id,
          sku: keepVariant.sku,
          stockQuantity: 5,
          price: 100,
          barcode: sharedBarcode,
          attributes: { Size: '1kg' },
        },
        {
          id: removeVariant.id,
          sku: removeVariant.sku,
          stockQuantity: 3,
          price: 120,
          barcode: sharedBarcode,
          attributes: { Size: '2kg' },
        },
      ]);

      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'var-keep', barcode: sharedBarcode }),
      );
      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'var-remove', barcode: sharedBarcode }),
      );
    });

    it('syncVariants with absolute prices below old basePrice recomputes base and adjustments', async () => {
      const cheapVariant = {
        id: 'var-cheap',
        sku: 'CHEAP-1',
        stockQuantity: 5,
        priceAdjustment: 0,
        options: { Size: '30ml' },
      };
      const dearVariant = {
        id: 'var-dear',
        sku: 'DEAR-1',
        stockQuantity: 3,
        priceAdjustment: 100,
        options: { Size: '60ml' },
      };
      productRepository.findOne.mockResolvedValue({
        ...product,
        basePrice: 490,
        variants: [cheapVariant, dearVariant],
      });
      variantRepository.find.mockResolvedValue([cheapVariant, dearVariant]);
      productRepository.save.mockImplementation((p: Record<string, unknown>) => Promise.resolve(p));

      await service.syncVariants('prod-1', 'user-1', [
        {
          id: cheapVariant.id,
          sku: cheapVariant.sku,
          stockQuantity: 5,
          price: 400,
          attributes: { Size: '30ml' },
        },
        {
          id: dearVariant.id,
          sku: dearVariant.sku,
          stockQuantity: 3,
          price: 590,
          attributes: { Size: '60ml' },
        },
      ]);

      expect(productRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ basePrice: 400 }),
      );
      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'var-cheap', priceAdjustment: 0 }),
      );
      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'var-dear', priceAdjustment: 190 }),
      );
    });

    // iss-0079 — syncing an absolute sell price of 0 or below must not rewrite basePrice.
    it('rejects syncing a variant price of 0 or below', async () => {
      variantRepository.find.mockResolvedValue([keepVariant]);

      await expect(
        service.syncVariants('prod-1', 'user-1', [
          {
            id: keepVariant.id,
            sku: keepVariant.sku,
            stockQuantity: 5,
            price: 0,
            attributes: { Size: '1kg' },
          },
        ]),
      ).rejects.toMatchObject({ response: { code: 'INVALID_PRICE' } });

      await expect(
        service.syncVariants('prod-1', 'user-1', [
          {
            id: keepVariant.id,
            sku: keepVariant.sku,
            stockQuantity: 5,
            price: -20,
            attributes: { Size: '1kg' },
          },
        ]),
      ).rejects.toMatchObject({ response: { code: 'INVALID_PRICE' } });

      expect(productRepository.save).not.toHaveBeenCalled();
      expect(variantRepository.save).not.toHaveBeenCalled();
    });

    it('retires syncVariants removal when order_items exist', async () => {
      variantRepository.find.mockResolvedValue([keepVariant, removeVariant]);
      orderItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);

      await service.syncVariants('prod-1', 'user-1', keepOnlyPayload);

      expect(variantRepository.softDelete).not.toHaveBeenCalled();
      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'var-remove',
          retiredAt: expect.any(Date),
        }),
      );
    });

    it('clears carts then soft-deletes when removal has cart_items only', async () => {
      variantRepository.find.mockResolvedValue([keepVariant, removeVariant]);
      cartItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);

      await service.syncVariants('prod-1', 'user-1', keepOnlyPayload);

      expect(cartItemRepository.delete).toHaveBeenCalled();
      expect(variantRepository.softDelete).toHaveBeenCalledWith('var-remove');
    });

    it('clears carts and retires when removal has orders and carts', async () => {
      variantRepository.find.mockResolvedValue([keepVariant, removeVariant]);
      orderItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);
      cartItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);

      await service.syncVariants('prod-1', 'user-1', keepOnlyPayload);

      expect(cartItemRepository.delete).toHaveBeenCalled();
      expect(variantRepository.softDelete).not.toHaveBeenCalled();
      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'var-remove',
          retiredAt: expect.any(Date),
        }),
      );
    });

    it('soft-deletes unreferenced removeVariant', async () => {
      variantRepository.findOne.mockResolvedValue({
        ...removeVariant,
        product: { storeId: 'store-1' },
      });

      await service.removeVariant('var-remove', 'user-1');

      expect(variantRepository.softDelete).toHaveBeenCalledWith('var-remove');
    });

    it('retires removeVariant when variant has order_items only', async () => {
      variantRepository.findOne.mockResolvedValue({
        ...removeVariant,
        product: { storeId: 'store-1' },
      });
      orderItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);

      await service.removeVariant('var-remove', 'user-1');

      expect(variantRepository.softDelete).not.toHaveBeenCalled();
      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'var-remove',
          retiredAt: expect.any(Date),
        }),
      );
    });

    it('clears carts then soft-deletes removeVariant when cart_items only', async () => {
      variantRepository.findOne.mockResolvedValue({
        ...removeVariant,
        product: { storeId: 'store-1' },
      });
      cartItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);

      await service.removeVariant('var-remove', 'user-1');

      expect(cartItemRepository.delete).toHaveBeenCalled();
      expect(variantRepository.softDelete).toHaveBeenCalledWith('var-remove');
    });

    it('clears carts and retires removeVariant when orders and carts', async () => {
      variantRepository.findOne.mockResolvedValue({
        ...removeVariant,
        product: { storeId: 'store-1' },
      });
      orderItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);
      cartItemRepository.find.mockResolvedValue([{ variantId: 'var-remove' }]);

      await service.removeVariant('var-remove', 'user-1');

      expect(cartItemRepository.delete).toHaveBeenCalled();
      expect(variantRepository.softDelete).not.toHaveBeenCalled();
      expect(variantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'var-remove',
          retiredAt: expect.any(Date),
        }),
      );
    });

    it.each([
      {
        label: 'unreferenced',
        orderRefs: [] as Array<{ variantId: string }>,
        cartRefs: [] as Array<{ variantId: string }>,
        disposition: VariantRemovalDisposition.DELETE,
      },
      {
        label: 'orders-only',
        orderRefs: [{ variantId: 'var-remove' }],
        cartRefs: [],
        disposition: VariantRemovalDisposition.RETIRE,
      },
      {
        label: 'carts-only',
        orderRefs: [],
        cartRefs: [{ variantId: 'var-remove' }],
        disposition: VariantRemovalDisposition.CLEAR_CART_AND_DELETE,
      },
      {
        label: 'both',
        orderRefs: [{ variantId: 'var-remove' }],
        cartRefs: [{ variantId: 'var-remove' }],
        disposition: VariantRemovalDisposition.RETIRE,
      },
    ])(
      'impact reports disposition $disposition for $label fixtures and never blocks',
      async ({ orderRefs, cartRefs, disposition }) => {
        orderItemRepository.find.mockResolvedValue(orderRefs);
        cartItemRepository.find.mockResolvedValue(cartRefs);
        variantRepository.find.mockResolvedValue([keepVariant, removeVariant]);

        const impact = await service.getProductVariantSyncImpact(
          'prod-1',
          'user-1',
          keepOnlyPayload,
        );

        expect(impact.blocked).toBe(false);
        expect(impact.kept).toBe(1);
        expect(impact.new).toBe(0);
        expect(impact.removed).toBe(1);
        expect(impact.removedVariants[0]).toEqual(
          expect.objectContaining({
            id: 'var-remove',
            sku: 'REMOVE-1',
            optionKey: 'Size:2kg',
            disposition,
          }),
        );

        await service.syncVariants('prod-1', 'user-1', keepOnlyPayload);
        if (disposition === VariantRemovalDisposition.RETIRE) {
          expect(variantRepository.save).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'var-remove', retiredAt: expect.any(Date) }),
          );
        } else {
          expect(variantRepository.softDelete).toHaveBeenCalledWith('var-remove');
        }
      },
    );

    it('returns AC-001 style counts for keep/new/unreferenced remove', async () => {
      const newItem = {
        sku: 'NEW-1',
        stockQuantity: 2,
        attributes: { Size: '5kg' },
      };
      const keepA = {
        id: 'var-a',
        sku: 'A',
        stockQuantity: 1,
        priceAdjustment: 0,
        options: { Size: 'S' },
      };
      const keepB = {
        id: 'var-b',
        sku: 'B',
        stockQuantity: 1,
        priceAdjustment: 0,
        options: { Size: 'M' },
      };
      const keepC = {
        id: 'var-c',
        sku: 'C',
        stockQuantity: 1,
        priceAdjustment: 0,
        options: { Size: 'L' },
      };
      const removeUnreferenced = {
        id: 'var-old',
        sku: 'OLD',
        stockQuantity: 1,
        priceAdjustment: 0,
        options: { Size: 'XL' },
      };

      productRepository.findOne.mockResolvedValue({
        ...product,
        variants: [keepA, keepB, keepC, removeUnreferenced],
      });

      const impact = await service.getProductVariantSyncImpact('prod-1', 'user-1', [
        { id: keepA.id, sku: keepA.sku, stockQuantity: 1, attributes: { Size: 'S' } },
        { id: keepB.id, sku: keepB.sku, stockQuantity: 1, attributes: { Size: 'M' } },
        { id: keepC.id, sku: keepC.sku, stockQuantity: 1, attributes: { Size: 'L' } },
        newItem,
        {
          sku: 'NEW-2',
          stockQuantity: 2,
          attributes: { Size: 'XXL' },
        },
      ]);

      expect(impact).toEqual(
        expect.objectContaining({
          kept: 3,
          new: 2,
          removed: 1,
          blocked: false,
        }),
      );
      expect(impact.removedVariants).toEqual([
        expect.objectContaining({
          id: 'var-old',
          sku: 'OLD',
          reasons: [],
        }),
      ]);
    });
  });

  it('generates unique slug when duplicate exists', async () => {
    productRepository.findOne.mockResolvedValueOnce({ id: 'existing' }).mockResolvedValueOnce(null);

    const result = await service.create('user-1', 'store-1', { name: 'Dog Food', basePrice: 100 });

    expect(result.slug).toBe('dog-food-1');
  });

  describe('createWithVariants', () => {
    const baseInput = {
      name: 'Organic Cat Food',
      variants: [{ name: 'Flavour', values: ['Chicken'] }],
      variantItems: [{ sku: 'CAT-1', stock: 10, price: 199, options: { Flavour: 'Chicken' } }],
    };

    it('rejects when no variant option groups are provided', async () => {
      await expect(
        service.createWithVariants('user-1', 'store-1', {
          name: 'Cat Food',
          variants: [],
          variantItems: [{ sku: 'A', stock: 1, price: 10, options: {} }],
        }),
      ).rejects.toMatchObject({ response: { code: 'VARIANTS_REQUIRED' } });
    });

    // iss-0079 — creating a product with variant prices rejects 0 and negative amounts.
    it('rejects a variant item priced at 0', async () => {
      await expect(
        service.createWithVariants('user-1', 'store-1', {
          name: 'Cat Food',
          variants: [{ name: 'Flavour', values: ['Chicken'] }],
          variantItems: [{ sku: 'FREE', stock: 1, price: 0, options: { Flavour: 'Chicken' } }],
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_PRICE' } });
      expect(productRepository.save).not.toHaveBeenCalled();
    });

    it('rejects when no variant items are provided', async () => {
      await expect(
        service.createWithVariants('user-1', 'store-1', {
          name: 'Cat Food',
          variants: [{ name: 'Flavour', values: ['Chicken'] }],
          variantItems: [],
        }),
      ).rejects.toMatchObject({ response: { code: 'VARIANT_ITEMS_REQUIRED' } });
    });

    it('rejects a variant item with an option value outside the group', async () => {
      await expect(
        service.createWithVariants('user-1', 'store-1', {
          name: 'Cat Food',
          variants: [{ name: 'Flavour', values: ['Chicken'] }],
          variantItems: [{ sku: 'A', stock: 1, price: 10, options: { Flavour: 'Beef' } }],
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_VARIANT_OPTIONS' } });
    });

    it('rejects a variant item missing a declared group', async () => {
      await expect(
        service.createWithVariants('user-1', 'store-1', {
          name: 'Cat Food',
          variants: [
            { name: 'Flavour', values: ['Chicken'] },
            { name: 'Size', values: ['S'] },
          ],
          variantItems: [{ sku: 'A', stock: 1, price: 10, options: { Flavour: 'Chicken' } }],
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_VARIANT_OPTIONS' } });
    });

    it('rejects duplicate SKUs within the request', async () => {
      await expect(
        service.createWithVariants('user-1', 'store-1', {
          name: 'Cat Food',
          variants: [{ name: 'Flavour', values: ['Chicken', 'Fish'] }],
          variantItems: [
            { sku: 'DUP', stock: 1, price: 10, options: { Flavour: 'Chicken' } },
            { sku: 'DUP', stock: 2, price: 20, options: { Flavour: 'Fish' } },
          ],
        }),
      ).rejects.toMatchObject({ response: { code: 'SKU_EXISTS' } });
    });

    it('rejects duplicate option combinations', async () => {
      await expect(
        service.createWithVariants('user-1', 'store-1', {
          name: 'Cat Food',
          variants: [{ name: 'Flavour', values: ['Chicken'] }],
          variantItems: [
            { sku: 'A', stock: 1, price: 10, options: { Flavour: 'Chicken' } },
            { sku: 'B', stock: 2, price: 20, options: { Flavour: 'Chicken' } },
          ],
        }),
      ).rejects.toMatchObject({ response: { code: 'DUPLICATE_VARIANT_COMBINATION' } });
    });

    it('throws when the category name does not exist', async () => {
      variantRepository.findOne.mockResolvedValue(null);
      taxonomyService.getApprovedCategoryByName.mockRejectedValue(
        new BadRequestException({ code: 'CATEGORY_NOT_FOUND', message: 'nope' }),
      );

      await expect(
        service.createWithVariants('user-1', 'store-1', {
          ...baseInput,
          category: 'Missing Category',
        }),
      ).rejects.toMatchObject({ response: { code: 'CATEGORY_NOT_FOUND' } });
    });

    it('throws when a tag name does not exist', async () => {
      variantRepository.findOne.mockResolvedValue(null);
      taxonomyService.getApprovedTagsByNames.mockRejectedValue(
        new BadRequestException({ code: 'TAG_NOT_FOUND', message: 'nope' }),
      );

      await expect(
        service.createWithVariants('user-1', 'store-1', {
          ...baseInput,
          tags: ['unknown-tag'],
        }),
      ).rejects.toMatchObject({ response: { code: 'TAG_NOT_FOUND' } });
    });

    it('rejects when a SKU already exists', async () => {
      variantRepository.findOne.mockResolvedValue({ id: 'v0', sku: 'CAT-1' });

      await expect(
        service.createWithVariants('user-1', 'store-1', baseInput),
      ).rejects.toMatchObject({ response: { code: 'SKU_EXISTS' } });
    });

    it('creates a product with variant items and derives base price', async () => {
      productRepository.findOne.mockImplementation((opts: { where?: { id?: string } }) => {
        if (opts.where?.id) {
          return Promise.resolve({ id: 'prod-1', storeId: 'store-1', variants: [] });
        }
        return Promise.resolve(null);
      });
      variantRepository.findOne.mockResolvedValue(null);

      const result = await service.createWithVariants('user-1', 'store-1', {
        name: 'Cat Food',
        variants: [{ name: 'Flavour', values: ['Chicken', 'Fish'] }],
        variantItems: [
          { sku: 'CHK', stock: 10, price: 499, options: { Flavour: 'Chicken' } },
          { sku: 'FISH', stock: 5, price: 519, options: { Flavour: 'Fish' } },
        ],
      });

      expect(result.id).toBe('prod-1');
      // base price = cheapest variant item; adjustments preserve absolute prices
      const savedProductCall = productRepository.save.mock.calls[0] as
        [Record<string, unknown>] | undefined;
      const savedProduct = savedProductCall?.[0] as {
        basePrice: number;
        status: ProductStatus;
      };
      expect(savedProduct.basePrice).toBe(499);
      // products from the public API are always forced to draft
      expect(savedProduct.status).toBe(ProductStatus.DRAFT);
      expect(variantRepository.save).toHaveBeenCalledTimes(2);
    });

    it('persists product and variant compareAtPrice on public create', async () => {
      productRepository.findOne.mockImplementation((opts: { where?: { id?: string } }) => {
        if (opts.where?.id) {
          return Promise.resolve({ id: 'prod-1', storeId: 'store-1', variants: [] });
        }
        return Promise.resolve(null);
      });
      variantRepository.findOne.mockResolvedValue(null);

      await service.createWithVariants('user-1', 'store-1', {
        name: 'Cat Food',
        compareAtPrice: 699,
        variants: [{ name: 'Flavour', values: ['Chicken'] }],
        variantItems: [
          {
            sku: 'CHK',
            stock: 10,
            price: 499,
            compareAtPrice: 599,
            options: { Flavour: 'Chicken' },
          },
        ],
      });

      const savedProductCall = productRepository.save.mock.calls[0] as
        [Record<string, unknown>] | undefined;
      expect(savedProductCall?.[0]).toMatchObject({ compareAtPrice: 699 });
      expect(variantRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ compareAtPrice: 599 }),
      );
    });

    it('persists listingKind on public create', async () => {
      productRepository.findOne.mockImplementation((opts: { where?: { id?: string } }) => {
        if (opts.where?.id) {
          return Promise.resolve({ id: 'prod-1', storeId: 'store-1', variants: [] });
        }
        return Promise.resolve(null);
      });
      variantRepository.findOne.mockResolvedValue(null);

      await service.createWithVariants('user-1', 'store-1', {
        ...baseInput,
        listingKind: ProductListingKind.SPECIAL,
      });

      const savedProductCall = productRepository.save.mock.calls[0] as
        [Record<string, unknown>] | undefined;
      expect(savedProductCall?.[0]).toMatchObject({
        listingKind: ProductListingKind.SPECIAL,
      });
    });

    it('imports images before create and stores only storage URLs', async () => {
      productRepository.findOne.mockImplementation((opts: { where?: { id?: string } }) => {
        if (opts.where?.id) {
          return Promise.resolve({ id: 'prod-1', storeId: 'store-1', variants: [] });
        }
        return Promise.resolve(null);
      });
      variantRepository.findOne.mockResolvedValue(null);
      storageService.importImageFromUrl.mockResolvedValue({
        url: 'https://cdn.example.com/products/stored.webp',
        key: 'products/stored.webp',
      });

      await service.createWithVariants('user-1', 'store-1', {
        ...baseInput,
        images: ['https://source.example.com/photo.jpg'],
      });

      expect(storageService.importImageFromUrl).toHaveBeenCalledWith(
        'https://source.example.com/photo.jpg',
        'products',
      );
      expect(imageRepository.manager.transaction).toHaveBeenCalled();
      const savedArgs = (
        imageRepository.manager.transaction.mock.calls[0] as [
          (manager: { save: jest.Mock; create: jest.Mock; delete: jest.Mock }) => Promise<void>,
        ]
      )[0];
      const manager = {
        delete: jest.fn().mockResolvedValue(undefined),
        create: jest.fn((_entity: unknown, data: Record<string, unknown>) => data),
        save: jest.fn((data: Record<string, unknown>) => Promise.resolve(data)),
      };
      await savedArgs(manager);
      expect(manager.save).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://cdn.example.com/products/stored.webp',
          isThumbnail: true,
        }),
      );
      expect(manager.save).not.toHaveBeenCalledWith(
        expect.objectContaining({ url: 'https://source.example.com/photo.jpg' }),
      );
    });

    it('fails create when image import fails (no product write)', async () => {
      variantRepository.findOne.mockResolvedValue(null);
      storageService.importImageFromUrl.mockRejectedValue(
        new BadRequestException({ code: 'IMAGE_TOO_LARGE', message: 'too big' }),
      );

      await expect(
        service.createWithVariants('user-1', 'store-1', {
          ...baseInput,
          images: ['https://source.example.com/huge.jpg'],
        }),
      ).rejects.toMatchObject({ response: { code: 'IMAGE_TOO_LARGE' } });

      expect(productRepository.save).not.toHaveBeenCalled();
    });

    it('resolves category and tags by name on happy path', async () => {
      productRepository.findOne.mockImplementation((opts: { where?: { id?: string } }) => {
        if (opts.where?.id) {
          return Promise.resolve({ id: 'prod-1', storeId: 'store-1', variants: [] });
        }
        return Promise.resolve(null);
      });
      variantRepository.findOne.mockResolvedValue(null);
      taxonomyService.getApprovedCategoryByName.mockResolvedValue({
        id: 'cat-1',
        name: 'Cat Food',
      });
      taxonomyService.getApprovedTagsByNames.mockResolvedValue([{ id: 'tag-1', name: 'organic' }]);
      taxonomyService.getApprovedCategory.mockResolvedValue({
        id: 'cat-1',
        name: 'Cat Food',
      });
      taxonomyService.getApprovedTags.mockResolvedValue([{ id: 'tag-1', name: 'organic' }]);

      await service.createWithVariants('user-1', 'store-1', {
        ...baseInput,
        category: 'Cat Food',
        tags: ['organic'],
      });

      expect(taxonomyService.getApprovedCategoryByName).toHaveBeenCalledWith('Cat Food');
      expect(taxonomyService.getApprovedTagsByNames).toHaveBeenCalledWith(['organic']);
      const savedProductCall = productRepository.save.mock.calls[0] as
        [Record<string, unknown>] | undefined;
      const savedProduct = savedProductCall?.[0] as {
        categoryId: string;
        taxonomyTags: Array<{ id: string; name: string }>;
      };
      expect(savedProduct.categoryId).toBe('cat-1');
      expect(savedProduct.taxonomyTags).toEqual([{ id: 'tag-1', name: 'organic' }]);
    });

    it('persists variant items with sku, stock, and price adjustments', async () => {
      productRepository.findOne.mockImplementation((opts: { where?: { id?: string } }) => {
        if (opts.where?.id) {
          return Promise.resolve({ id: 'prod-1', storeId: 'store-1', variants: [] });
        }
        return Promise.resolve(null);
      });
      variantRepository.findOne.mockResolvedValue(null);

      await service.createWithVariants('user-1', 'store-1', {
        name: 'Cat Food',
        variants: [{ name: 'Flavour', values: ['Chicken', 'Fish'] }],
        variantItems: [
          { sku: 'CHK', stock: 10, price: 499, options: { Flavour: 'Chicken' } },
          { sku: 'FISH', stock: 5, price: 519, options: { Flavour: 'Fish' } },
        ],
      });

      const savedVariants = (
        variantRepository.save.mock.calls as Array<[Record<string, unknown>]>
      ).map((call) => call[0]);
      expect(savedVariants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            sku: 'CHK',
            stockQuantity: 10,
            priceAdjustment: 0,
            options: { Flavour: 'Chicken' },
          }),
          expect.objectContaining({
            sku: 'FISH',
            stockQuantity: 5,
            priceAdjustment: 20,
            options: { Flavour: 'Fish' },
          }),
        ]),
      );
    });
  });
});
