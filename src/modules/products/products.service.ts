import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, SelectQueryBuilder } from 'typeorm';
import { Product, ProductListingKind, ProductStatus } from '../../database/entities/product.entity';
import { StoreStatus } from '../../database/entities/store.entity';
import { ProductVariant } from '../../database/entities/product-variant.entity';
import { ProductImage } from '../../database/entities/product-image.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { CartItem } from '../../database/entities/cart-item.entity';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import {
  CreateProductDto,
  UpdateProductDto,
  CreateVariantDto,
  UpdateVariantDto,
  ProductQueryDto,
} from './dto';
import { PaginatedResponse } from '../../common/interfaces';
import { generateSlug as slugify } from '../../common/utils/slug.util';
import { optionOrderFromItems } from './variant-option-order';
import { StoresService } from '../stores/stores.service';
import { ShippingOptionsService } from '../stores/shipping-options.service';
import { TaxonomyService } from '../taxonomy/taxonomy.service';
import { Tag } from '../../database/entities/tag.entity';
import { Category } from '../../database/entities/category.entity';
import { PetType } from '../../database/entities/pet-type.entity';
import { Brand } from '../../database/entities/brand.entity';
import {
  formatPublishChecklistMessage,
  getProductPublishChecklist,
  ProductPublishChecklist,
} from './product-publish.validation';
import { payablePriceSortExpression } from './payable-price-sort';
import { assertPositiveSellPrice } from './sell-price';
import { SearchService } from '../search/search.service';
import { SearchKeywordService } from '../search/search-keyword.service';
import { productSearchKeywordsMatchSql } from '../search/search-keyword-match.util';
import { applyPublicListingKindFilter } from './product-listing-kind.util';
import { SearchEmbeddingQueueService } from '../search/embedding/search-embedding-queue.service';
import { StorageService } from '../storage/storage.service';
import { PUBLIC_API_MAX_PRODUCT_IMAGES } from '../storage/upload.rules';
import {
  ProductVariantSyncImpact,
  VariantRemovalBlockReason,
  VariantRemovalBlockerFlags,
  VariantRemovalDisposition,
} from './variant-removal.types';

type SyncVariantItem = {
  id?: string;
  sku: string;
  stockQuantity: number;
  /** Absolute THB sell price. When set, sync recomputes product.basePrice. */
  price?: number;
  priceModifier?: number;
  compareAtPrice?: number | null;
  barcode?: string | null;
  attributes: Record<string, string>;
};

const MAX_VARIANT_BARCODE_LENGTH = 64;

export type BatchPublishProductFailure = {
  productId: string;
  code: string;
  message: string;
};

export type BatchPublishProductsResult = {
  publishedCount: number;
  failedCount: number;
  publishedIds: string[];
  failures: BatchPublishProductFailure[];
};

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(ProductVariant)
    private variantRepository: Repository<ProductVariant>,
    @InjectRepository(ProductImage)
    private imageRepository: Repository<ProductImage>,
    @InjectRepository(OrderItem)
    private readonly orderItemRepository: Repository<OrderItem>,
    @InjectRepository(CartItem)
    private readonly cartItemRepository: Repository<CartItem>,
    private readonly storesService: StoresService,
    private readonly taxonomyService: TaxonomyService,
    private readonly shippingOptionsService: ShippingOptionsService,
    private readonly storageService: StorageService,
    @Optional() private readonly searchService?: SearchService,
    @Optional() private readonly searchKeywordService?: SearchKeywordService,
    @Optional() private readonly searchEmbeddingQueueService?: SearchEmbeddingQueueService,
  ) {}

  private async enqueueEmbeddingIfPublished(product: Product): Promise<void> {
    if (product.status !== ProductStatus.PUBLISHED) {
      return;
    }

    await this.searchEmbeddingQueueService?.enqueueProductEmbedding(product.id);
  }

  private async enqueueEmbeddingsForPublished(productIds: string[]): Promise<void> {
    if (productIds.length === 0) {
      return;
    }
    await this.searchEmbeddingQueueService?.enqueueProductEmbeddings(productIds);
  }

  private shouldReembedAfterUpdate(
    previousStatus: ProductStatus,
    saved: Product,
    updateProductDto: UpdateProductDto,
  ): boolean {
    if (saved.status !== ProductStatus.PUBLISHED) {
      return false;
    }

    if (previousStatus !== ProductStatus.PUBLISHED) {
      return true;
    }

    const materialKeys: Array<keyof UpdateProductDto> = [
      'name',
      'description',
      'category',
      'categoryId',
      'petTypeId',
      'brandId',
      'tags',
      'tagIds',
    ];

    return materialKeys.some((key) => updateProductDto[key] !== undefined);
  }

  private async assertStoreAccess(
    userId: string,
    storeId: string,
    action: string,
    requireActive = true,
    role?: string,
  ): Promise<void> {
    // Admin may act on any existing store (including suspended). Vendors keep
    // membership + live suspension checks.
    if (action !== 'access') {
      await this.storesService.assertStoreSalesWriteIfVendor(role, userId, storeId);
      await this.storesService.assertActorStoreAccess(role, userId, storeId, {
        requireActive: role === 'admin' ? false : requireActive,
        action,
      });
      return;
    }
    await this.storesService.assertActorStoreAccess(role, userId, storeId, {
      requireActive: role === 'admin' ? false : requireActive,
      action,
    });
  }

  async resolveActiveStoreId(userId: string, storeId?: string, role?: string): Promise<string> {
    if (storeId) {
      // Read-only resolution (viewing own products/checklist) stays allowed even
      // while suspended; mutations re-assert with requireActive via the
      // dedicated assertStoreAccess calls in create/update/delete/publish below.
      await this.assertStoreAccess(userId, storeId, 'access', false, role);
      return storeId;
    }

    if (role === 'admin') {
      throw new BadRequestException({
        code: 'STORE_ID_REQUIRED',
        message: 'Store ID is required for admin store operations',
      });
    }

    const defaultStoreId = await this.storesService.resolveDefaultStoreId(userId);
    if (!defaultStoreId) {
      throw new BadRequestException({
        code: 'NO_ACTIVE_STORE',
        message: 'No active store. Switch to a store and try again.',
      });
    }

    return defaultStoreId;
  }

  private generateSlug(name: string): string {
    return slugify(name, 'product');
  }

  private async resolveTaxonomyFields(input: {
    category?: string;
    categoryId?: string;
    tags?: string[];
    tagIds?: string[];
    petTypeId?: string;
    brandId?: string;
  }): Promise<{
    category: string | null | undefined;
    categoryId: string | null | undefined;
    categoryRelation: Category | null | undefined;
    tags: string[] | undefined;
    taxonomyTags: Tag[] | undefined;
    petTypeId: string | null | undefined;
    petTypeRelation: PetType | null | undefined;
    brandId: string | null | undefined;
    brandRelation: Brand | null | undefined;
  }> {
    const hasCategoryId = input.categoryId !== undefined;
    const hasTagIds = input.tagIds !== undefined;
    const hasPetTypeId = input.petTypeId !== undefined;
    const hasBrandId = input.brandId !== undefined;

    if (!hasCategoryId && !hasTagIds && !hasPetTypeId && !hasBrandId) {
      return {
        category: input.category,
        categoryId: undefined,
        categoryRelation: undefined,
        tags: input.tags,
        taxonomyTags: undefined,
        petTypeId: undefined,
        petTypeRelation: undefined,
        brandId: undefined,
        brandRelation: undefined,
      };
    }

    let category = input.category;
    let categoryId: string | null | undefined = input.categoryId ?? null;
    let categoryRelation: Category | null | undefined;
    let tags = input.tags;
    let taxonomyTags: Tag[] | undefined;
    let petTypeId: string | null | undefined = input.petTypeId ?? null;
    let petTypeRelation: PetType | null | undefined;
    let brandId: string | null | undefined = input.brandId ?? null;
    let brandRelation: Brand | null | undefined;

    if (hasCategoryId) {
      if (input.categoryId) {
        const resolvedCategory = await this.taxonomyService.getApprovedCategory(input.categoryId);
        categoryId = resolvedCategory.id;
        category = resolvedCategory.name;
        categoryRelation = resolvedCategory;
      } else {
        categoryId = null;
        categoryRelation = null;
      }
    }

    if (hasTagIds) {
      taxonomyTags = await this.taxonomyService.getApprovedTags(input.tagIds ?? []);
      tags = taxonomyTags.map((tag) => tag.name);
    }

    if (hasPetTypeId) {
      if (input.petTypeId) {
        const resolvedPetType = await this.taxonomyService.getApprovedPetType(input.petTypeId);
        petTypeId = resolvedPetType.id;
        petTypeRelation = resolvedPetType;
      } else {
        petTypeId = null;
        petTypeRelation = null;
      }
    }

    if (hasBrandId) {
      if (input.brandId) {
        const resolvedBrand = await this.taxonomyService.getApprovedBrand(input.brandId);
        brandId = resolvedBrand.id;
        brandRelation = resolvedBrand;
      } else {
        brandId = null;
        brandRelation = null;
      }
    }

    return {
      category,
      categoryId,
      categoryRelation,
      tags,
      taxonomyTags,
      petTypeId,
      petTypeRelation,
      brandId,
      brandRelation,
    };
  }

  // Create product
  async create(
    userId: string,
    storeId: string,
    createProductDto: CreateProductDto,
    role?: string,
  ): Promise<Product> {
    await this.assertStoreAccess(userId, storeId, 'create products', true, role);
    const { name, categoryId, tagIds, petTypeId, brandId, category, tags, ...productData } =
      createProductDto;
    const taxonomy = await this.resolveTaxonomyFields({
      category,
      categoryId,
      tags,
      tagIds,
      petTypeId,
      brandId,
    });

    // Generate unique slug within store
    let slug = this.generateSlug(name);
    let slugExists = await this.productRepository.findOne({
      where: { storeId, slug },
    });
    let counter = 1;
    while (slugExists) {
      slug = `${this.generateSlug(name)}-${counter}`;
      slugExists = await this.productRepository.findOne({
        where: { storeId, slug },
      });
      counter++;
    }

    const product = this.productRepository.create({
      ...productData,
      ...taxonomy,
      name,
      slug,
      storeId,
      status: ProductStatus.DRAFT,
    });

    if (this.searchKeywordService) {
      await this.searchKeywordService.assignKeywordsToProduct(product);
    }

    return this.productRepository.save(product);
  }

  /**
   * Create a product together with its variant items for the public REST API.
   *
   * Mirrors the vendor UI create flow exactly: the caller declares variant
   * option groups (the parent "variants", e.g. "สี"/"ขนาด") plus the concrete
   * variant items (child combinations that carry sku/stock/price and select one
   * value per group). Each variant item becomes one ProductVariant row whose
   * `options` map is the selected combination — matching how `syncVariants`
   * persists the admin variants spreadsheet.
   *
   * Taxonomy is resolved by NAME against approved records (throws if missing).
   * The product base price is derived from the cheapest variant item rather
   * than accepted as input, and each item stores the difference as its price
   * adjustment. Optional `images` are source URLs downloaded into object storage
   * before create; only storage URLs are persisted.
   */
  async createWithVariants(
    userId: string,
    storeId: string,
    input: {
      name: string;
      description?: string;
      warning?: string;
      expiryDate?: string;
      category?: string;
      tags?: string[];
      petType?: string;
      brand?: string;
      images?: string[];
      compareAtPrice?: number;
      listingKind?: ProductListingKind;
      variants: Array<{ name: string; values: string[] }>;
      variantItems: Array<{
        sku: string;
        stock: number;
        price: number;
        barcode?: string;
        compareAtPrice?: number;
        options: Record<string, string>;
      }>;
    },
    role?: string,
  ): Promise<Product> {
    await this.assertStoreAccess(userId, storeId, 'create products', true, role);

    // Normalize + validate option groups (parent "variants")
    const groups = (input.variants ?? []).map((group) => ({
      name: group.name.trim(),
      values: [...new Set((group.values ?? []).map((value) => value.trim()).filter(Boolean))],
    }));
    if (!groups.length || groups.some((group) => !group.name || !group.values.length)) {
      throw new BadRequestException({
        code: 'VARIANTS_REQUIRED',
        message: 'At least one variant option group with a name and values is required',
      });
    }

    const groupNames = groups.map((group) => group.name);
    if (new Set(groupNames).size !== groupNames.length) {
      throw new BadRequestException({
        code: 'DUPLICATE_VARIANT_GROUP',
        message: 'Variant option group names must be unique',
      });
    }
    const valuesByGroup = new Map(groups.map((group) => [group.name, new Set(group.values)]));

    // Validate variant items (child combinations that carry sku/stock/price)
    const items = input.variantItems ?? [];
    if (!items.length) {
      throw new BadRequestException({
        code: 'VARIANT_ITEMS_REQUIRED',
        message: 'At least one variant item is required',
      });
    }

    for (const item of items) {
      assertPositiveSellPrice(Number(item.price));
    }

    const skus = new Set<string>();
    const comboKeys = new Set<string>();
    for (const item of items) {
      const optionNames = Object.keys(item.options ?? {});
      // Each item must select exactly one value for every declared group
      if (
        optionNames.length !== groupNames.length ||
        !groupNames.every((name) => optionNames.includes(name))
      ) {
        throw new BadRequestException({
          code: 'INVALID_VARIANT_OPTIONS',
          message: `Variant item "${item.sku}" must specify a value for each variant group: ${groupNames.join(', ')}`,
        });
      }
      // Every selected value must be one of the group's declared values
      for (const name of groupNames) {
        const value = String(item.options[name]).trim();
        if (!valuesByGroup.get(name)!.has(value)) {
          throw new BadRequestException({
            code: 'INVALID_VARIANT_OPTIONS',
            message: `Variant item "${item.sku}" has invalid value "${value}" for option "${name}"`,
          });
        }
      }
      // Reject duplicate SKUs within the payload
      if (skus.has(item.sku)) {
        throw new BadRequestException({
          code: 'SKU_EXISTS',
          message: `Duplicate SKU "${item.sku}" in request`,
        });
      }
      skus.add(item.sku);
      // Reject duplicate option combinations
      const comboKey = groupNames
        .map((name) => `${name}:${String(item.options[name]).trim()}`)
        .join('|');
      if (comboKeys.has(comboKey)) {
        throw new BadRequestException({
          code: 'DUPLICATE_VARIANT_COMBINATION',
          message: `Duplicate variant combination for options: ${comboKey}`,
        });
      }
      comboKeys.add(comboKey);
    }

    // Pre-check SKU uniqueness before any writes (mirrors addVariant's check)
    const existingSku = await this.variantRepository.findOne({
      where: { sku: In([...skus]) },
    });
    if (existingSku) {
      throw new BadRequestException({
        code: 'SKU_EXISTS',
        message: `SKU "${existingSku.sku}" already exists`,
      });
    }

    // Download + store images before any DB writes so a bad URL fails the whole create.
    const storageImageUrls = await this.importProductImagesFromSourceUrls(input.images);

    // Resolve taxonomy by name against approved records (throws if missing)
    let categoryId: string | undefined;
    if (input.category) {
      const category = await this.taxonomyService.getApprovedCategoryByName(input.category);
      categoryId = category.id;
    }

    let tagIds: string[] | undefined;
    if (input.tags?.length) {
      const tags = await this.taxonomyService.getApprovedTagsByNames(input.tags);
      tagIds = tags.map((tag) => tag.id);
    }

    let petTypeId: string | undefined;
    if (input.petType) {
      const petType = await this.taxonomyService.getApprovedPetTypeByName(input.petType);
      petTypeId = petType.id;
    }

    let brandId: string | undefined;
    if (input.brand) {
      const brand = await this.taxonomyService.getApprovedBrandByName(input.brand);
      brandId = brand.id;
    }

    // Derive base price from the cheapest variant item; each item stores the
    // difference as its price adjustment so effective prices are preserved.
    const basePrice = Math.min(...items.map((item) => item.price));

    // Products created via the public API are always drafts; the vendor
    // reviews and publishes them from the admin panel.
    const product = await this.create(userId, storeId, {
      name: input.name,
      description: input.description,
      warning: input.warning,
      expiryDate: input.expiryDate,
      status: ProductStatus.DRAFT,
      basePrice,
      compareAtPrice: input.compareAtPrice,
      listingKind: input.listingKind,
      categoryId,
      tagIds,
      petTypeId,
      brandId,
    });

    // Persist each variant item as one ProductVariant (options = combination),
    // mirroring the admin variants sync (attributes only, no synthetic name).
    for (const item of items) {
      const options: Record<string, string> = {};
      for (const name of groupNames) {
        options[name] = String(item.options[name]).trim();
      }
      await this.addVariant(product.id, userId, {
        name: '',
        sku: item.sku,
        stockQuantity: item.stock,
        priceModifier: item.price - basePrice,
        barcode: item.barcode,
        compareAtPrice: item.compareAtPrice,
        attributes: options,
      });
    }

    if (storageImageUrls.length) {
      await this.replaceProductImagesWithStorageUrls(product.id, storageImageUrls);
    }

    return this.findOne(product.id);
  }

  private emptyPaginatedResponse(page: number, limit: number): PaginatedResponse<Product> {
    return {
      items: [],
      pagination: {
        page,
        limit,
        total: 0,
        totalPages: 0,
      },
    };
  }

  // Find products with filters and pagination
  async findAll(
    queryDto: ProductQueryDto,
    options?: { skipSmartSearch?: boolean },
  ): Promise<PaginatedResponse<Product>> {
    const { page = 1, limit = 20, sortBy = 'createdAt', sortOrder = 'DESC' } = queryDto;

    const resolvedDto: ProductQueryDto = { ...queryDto };

    const categoryArg = queryDto.category?.trim();
    if (categoryArg) {
      const resolvedCategory =
        await this.taxonomyService.resolveApprovedCategoryFilter(categoryArg);
      if (!resolvedCategory) {
        return this.emptyPaginatedResponse(page, limit);
      }
      resolvedDto.categoryId = resolvedCategory.id;
    }

    const tagArg = queryDto.tag?.trim();
    if (tagArg) {
      const resolvedTag = await this.taxonomyService.resolveApprovedTagFilter(tagArg);
      if (!resolvedTag) {
        return this.emptyPaginatedResponse(page, limit);
      }
      resolvedDto.tagId = resolvedTag.id;
      resolvedDto.tagName = resolvedTag.name;
    }

    if (
      !options?.skipSmartSearch &&
      resolvedDto.search?.trim() &&
      this.searchService?.isSmartSearchEnabled()
    ) {
      return this.searchService.searchProducts(resolvedDto);
    }

    const {
      search,
      storeId,
      categoryId,
      tagId,
      tagName,
      status,
      allStatuses,
      listingKind,
      includeSpecial,
      petTypeIds,
      brandIds,
      minPrice,
      maxPrice,
    } = resolvedDto;

    const skip = (page - 1) * limit;
    const filters = {
      search,
      storeId,
      categoryId,
      tagId,
      tagName,
      status,
      allStatuses,
      listingKind,
      includeSpecial,
      petTypeIds,
      brandIds,
      minPrice,
      maxPrice,
    };

    const idQueryBuilder = this.productRepository.createQueryBuilder('product');
    idQueryBuilder.select('product.id', 'id');
    this.applyProductListFilters(idQueryBuilder, filters);
    this.applyProductSorting(idQueryBuilder, sortBy, sortOrder, search);
    idQueryBuilder.offset(skip).limit(limit);

    const idRows = await idQueryBuilder.getRawMany<{ id: string }>();
    const ids = idRows.map((row) => row.id);

    const countQueryBuilder = this.productRepository.createQueryBuilder('product');
    this.applyProductListFilters(countQueryBuilder, filters);
    const totalRow = await countQueryBuilder
      .select('COUNT(product.id)', 'cnt')
      .getRawOne<{ cnt: string }>();
    const total = Number(totalRow?.cnt ?? 0);

    if (ids.length === 0) {
      return {
        items: [],
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    }

    const items = await this.hydrateProductsByIds(ids);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Load list/card relations without a images×variants×tags cartesian join.
   * Uses TypeORM query-per-relation strategy, then restores caller id order.
   */
  async hydrateProductsByIds(ids: string[]): Promise<Product[]> {
    if (ids.length === 0) {
      return [];
    }

    const products = await this.productRepository.find({
      where: { id: In(ids) },
      relations: [
        'store',
        'images',
        'variants',
        'categoryRelation',
        'petTypeRelation',
        'brandRelation',
        'taxonomyTags',
      ],
      relationLoadStrategy: 'query',
    });

    const byId = new Map(products.map((product) => [product.id, product]));
    return ids.map((id) => byId.get(id)).filter((product): product is Product => Boolean(product));
  }

  private applyProductListFilters(
    queryBuilder: SelectQueryBuilder<Product>,
    filters: {
      search?: string;
      storeId?: string;
      categoryId?: string;
      tagId?: string;
      tagName?: string;
      status?: ProductStatus;
      allStatuses?: boolean;
      listingKind?: ProductListingKind;
      includeSpecial?: boolean;
      petTypeIds?: string[];
      brandIds?: string[];
      minPrice?: number;
      maxPrice?: number;
    },
  ): void {
    const {
      search,
      storeId,
      categoryId,
      tagId,
      tagName,
      status,
      allStatuses,
      listingKind,
      includeSpecial,
      petTypeIds,
      brandIds,
      minPrice,
      maxPrice,
    } = filters;

    if (search) {
      const keywordClause = productSearchKeywordsMatchSql('product', ':searchRaw');
      queryBuilder.andWhere(
        `(product.name ILIKE :search OR product.description ILIKE :search OR ${keywordClause})`,
        {
          search: `%${search}%`,
          searchRaw: search.trim(),
        },
      );
    }

    if (storeId) {
      queryBuilder.andWhere('product.storeId = :storeId', { storeId });
    }

    if (!allStatuses) {
      queryBuilder.innerJoin('product.store', 'store');
      queryBuilder.andWhere('store.status = :approvedStoreStatus', {
        approvedStoreStatus: StoreStatus.APPROVED,
      });
    }

    if (categoryId) {
      queryBuilder.andWhere('product.categoryId = :categoryId', { categoryId });
    }

    if (tagId && tagName) {
      queryBuilder.andWhere(
        `(:tagName = ANY(product.tags) OR EXISTS (
            SELECT 1 FROM "product_tags" "pt"
            INNER JOIN "tags" "t" ON "t"."id" = "pt"."tag_id"
            WHERE "pt"."product_id" = product.id
              AND "t"."id" = :tagId
          ))`,
        { tagId, tagName },
      );
    }

    if (status) {
      queryBuilder.andWhere('product.status = :status', { status });
    } else if (!allStatuses) {
      queryBuilder.andWhere('product.status = :status', {
        status: ProductStatus.PUBLISHED,
      });
    }

    if (petTypeIds && petTypeIds.length > 0) {
      queryBuilder.andWhere('product.petTypeId IN (:...petTypeIds)', { petTypeIds });
    }

    if (brandIds && brandIds.length > 0) {
      queryBuilder.andWhere('product.brandId IN (:...brandIds)', { brandIds });
    }

    if (minPrice !== undefined) {
      queryBuilder.andWhere('product.basePrice >= :minPrice', { minPrice });
    }

    if (maxPrice !== undefined) {
      queryBuilder.andWhere('product.basePrice <= :maxPrice', { maxPrice });
    }

    applyPublicListingKindFilter(queryBuilder, 'product', {
      search,
      listingKind,
      allStatuses,
      includeSpecial,
    });
  }

  private applyProductSorting(
    queryBuilder: SelectQueryBuilder<Product>,
    sortBy: string,
    sortOrder: 'ASC' | 'DESC',
    search?: string,
  ): void {
    const excludedStatuses = [OrderStatus.CANCELLED, OrderStatus.REFUNDED];

    if (sortBy === 'soldCount') {
      queryBuilder
        .addSelect((subQuery) => {
          return subQuery
            .select('COALESCE(SUM(oi.quantity), 0)', 'sold_count')
            .from(OrderItem, 'oi')
            .innerJoin('oi.order', 'o')
            .innerJoin('oi.productVariant', 'salesVariant')
            .where('salesVariant.productId = product.id')
            .andWhere('o.status NOT IN (:...excludedStatuses)', { excludedStatuses });
        }, 'sold_count_sort')
        .orderBy('sold_count_sort', sortOrder);
      return;
    }

    if (sortBy === 'basePrice') {
      queryBuilder
        .addSelect(payablePriceSortExpression('product'), 'payable_price_sort')
        .orderBy('payable_price_sort', sortOrder);
      return;
    }

    if (sortBy === 'relevance') {
      if (search) {
        queryBuilder
          .addSelect(
            'CASE WHEN product.name ILIKE :relevancePrefix THEN 0 WHEN product.name ILIKE :relevanceContains THEN 1 ELSE 2 END',
            'relevance_rank',
          )
          .setParameter('relevancePrefix', `${search}%`)
          .setParameter('relevanceContains', `%${search}%`)
          .addOrderBy('relevance_rank', 'ASC');
      }
      queryBuilder
        .addSelect('product.createdAt', 'product_created_at')
        .addOrderBy('product.createdAt', 'DESC');
      return;
    }

    const allowedColumns: Record<string, string> = {
      createdAt: 'createdAt',
      averageRating: 'averageRating',
      name: 'name',
    };

    const column = allowedColumns[sortBy] ?? 'createdAt';
    queryBuilder
      .addSelect(`product.${column}`, `product_${column}`)
      .orderBy(`product.${column}`, sortOrder);
  }

  // Find product by ID
  async findOne(id: string): Promise<Product> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: [
        'store',
        'images',
        'variants',
        'categoryRelation',
        'petTypeRelation',
        'brandRelation',
        'taxonomyTags',
      ],
    });

    if (!product) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }

    return product;
  }

  async findOnePublished(id: string): Promise<Product> {
    const product = await this.findOne(id);
    if (product.status !== ProductStatus.PUBLISHED) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }
    this.assertPublishedStoreApproved(product);
    return product;
  }

  async findPublishedByIds(ids: string[]): Promise<Product[]> {
    if (ids.length === 0) {
      return [];
    }

    const products = await this.productRepository.find({
      where: { id: In(ids), status: ProductStatus.PUBLISHED },
      relations: [
        'store',
        'images',
        'variants',
        'categoryRelation',
        'petTypeRelation',
        'brandRelation',
        'taxonomyTags',
      ],
      relationLoadStrategy: 'query',
    });

    const byId = new Map(
      products
        .filter((product) => product.store?.status === StoreStatus.APPROVED)
        .map((product) => [product.id, product]),
    );
    return ids.map((id) => byId.get(id)).filter((product): product is Product => product != null);
  }

  // Find product by slug
  async findBySlug(storeId: string, slug: string): Promise<Product> {
    const product = await this.productRepository.findOne({
      where: { storeId, slug },
      relations: [
        'store',
        'images',
        'variants',
        'categoryRelation',
        'petTypeRelation',
        'brandRelation',
        'taxonomyTags',
      ],
    });

    if (!product) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }

    return product;
  }

  async findBySlugPublished(storeId: string, slug: string): Promise<Product> {
    const product = await this.findBySlug(storeId, slug);
    if (product.status !== ProductStatus.PUBLISHED) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }
    this.assertPublishedStoreApproved(product);
    return product;
  }

  /**
   * Public SEO path: `{product.slug}-{store.slug}` as a single URL segment.
   * Matched via concat so hyphens inside either slug do not require client-side splits.
   */
  async findByPath(path: string): Promise<Product> {
    const normalizedPath = path.trim();
    if (!normalizedPath) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }

    const product = await this.productRepository
      .createQueryBuilder('product')
      .innerJoinAndSelect('product.store', 'store')
      .leftJoinAndSelect('product.images', 'images')
      .leftJoinAndSelect('product.variants', 'variants')
      .leftJoinAndSelect('product.categoryRelation', 'categoryRelation')
      .leftJoinAndSelect('product.petTypeRelation', 'petTypeRelation')
      .leftJoinAndSelect('product.brandRelation', 'brandRelation')
      .leftJoinAndSelect('product.taxonomyTags', 'taxonomyTags')
      .where("product.slug || '-' || store.slug = :path", { path: normalizedPath })
      .andWhere('product.deleted_at IS NULL')
      .getOne();

    if (!product) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }

    return product;
  }

  async findByPathPublished(path: string): Promise<Product> {
    const product = await this.findByPath(path);
    if (product.status !== ProductStatus.PUBLISHED) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }
    this.assertPublishedStoreApproved(product);
    return product;
  }

  /** Public PDP/recommend: treat non-approved store products as not found. */
  private assertPublishedStoreApproved(product: Product): void {
    if (product.store?.status !== StoreStatus.APPROVED) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }
  }

  async getPublishChecklist(product: Product): Promise<ProductPublishChecklist> {
    const hasShipping = await this.shippingOptionsService.hasShippingOptions(product.storeId);
    return getProductPublishChecklist(product, { hasShipping });
  }

  async assertPublishable(product: Product): Promise<void> {
    const checklist = await this.getPublishChecklist(product);
    if (!checklist.canPublish) {
      throw new BadRequestException({
        code: 'PRODUCT_NOT_PUBLISHABLE',
        message: formatPublishChecklistMessage(checklist.missingKeys),
        details: {
          missingKeys: checklist.missingKeys,
        },
      });
    }
  }

  async publish(id: string, userId: string, role?: string): Promise<Product> {
    const product = await this.findOne(id);
    await this.assertStoreAccess(userId, product.storeId, 'publish products', true, role);
    await this.assertPublishable(product);
    product.status = ProductStatus.PUBLISHED;
    const saved = await this.productRepository.save(product);
    await this.enqueueEmbeddingIfPublished(saved);
    return saved;
  }

  static readonly BATCH_PUBLISH_MAX_IDS = 50;

  async publishMany(
    ids: string[],
    userId: string,
    role?: string,
  ): Promise<BatchPublishProductsResult> {
    const startedAt = Date.now();

    if (ids.length === 0) {
      throw new BadRequestException({
        code: 'BATCH_PUBLISH_EMPTY',
        message: 'At least one product id is required',
      });
    }

    if (ids.length > ProductsService.BATCH_PUBLISH_MAX_IDS) {
      throw new BadRequestException({
        code: 'BATCH_PUBLISH_TOO_MANY',
        message: `Cannot publish more than ${ProductsService.BATCH_PUBLISH_MAX_IDS} products at once`,
      });
    }

    const uniqueIds = [...new Set(ids)];
    // Scalars only — checklist media/price/stock validated via SQL below (no cascade save).
    const products = await this.productRepository.find({
      where: { id: In(uniqueIds) },
      select: ['id', 'storeId', 'status', 'name'],
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    this.logger.debug(
      `publishMany find: ${products.length}/${uniqueIds.length} products in ${Date.now() - startedAt}ms`,
    );

    const storeIds = [...new Set(products.map((product) => product.storeId))];
    for (const storeId of storeIds) {
      await this.assertStoreAccess(userId, storeId, 'publish products', true, role);
    }

    const shippingByStore = new Map<string, boolean>();
    for (const storeId of storeIds) {
      shippingByStore.set(storeId, await this.shippingOptionsService.hasShippingOptions(storeId));
    }

    const publishedIds: string[] = [];
    const failures: BatchPublishProductFailure[] = [];
    const candidatesByStore = new Map<string, string[]>();

    for (const id of uniqueIds) {
      const product = byId.get(id);
      if (!product) {
        failures.push({
          productId: id,
          code: 'PRODUCT_NOT_FOUND',
          message: 'Product not found',
        });
        continue;
      }

      if (product.status === ProductStatus.PUBLISHED) {
        publishedIds.push(id);
        continue;
      }

      if (!(shippingByStore.get(product.storeId) ?? false)) {
        failures.push({
          productId: id,
          code: 'PRODUCT_NOT_PUBLISHABLE',
          message: formatPublishChecklistMessage(['shipping']),
        });
        continue;
      }

      const list = candidatesByStore.get(product.storeId) ?? [];
      list.push(id);
      candidatesByStore.set(product.storeId, list);
    }

    const toPublish: string[] = [];
    for (const [storeId, candidateIds] of candidatesByStore) {
      const rows = await this.createPublishableForVendorQuery(storeId)
        .andWhere('product.id IN (:...candidateIds)', { candidateIds })
        .select('product.id', 'id')
        .getRawMany<{ id: string }>();
      const publishableIds = new Set(rows.map((row) => row.id));

      const failedIds: string[] = [];
      for (const id of candidateIds) {
        if (publishableIds.has(id)) {
          toPublish.push(id);
          publishedIds.push(id);
        } else {
          failedIds.push(id);
        }
      }

      if (failedIds.length > 0) {
        const failedProducts = await this.productRepository.find({
          where: { id: In(failedIds) },
          relations: ['images', 'variants'],
        });
        const failedById = new Map(failedProducts.map((product) => [product.id, product]));
        for (const id of failedIds) {
          const product = failedById.get(id);
          const checklist = product
            ? getProductPublishChecklist(product, { hasShipping: true })
            : null;
          failures.push({
            productId: id,
            code: 'PRODUCT_NOT_PUBLISHABLE',
            message: checklist
              ? formatPublishChecklistMessage(checklist.missingKeys)
              : 'Product is not publishable',
          });
        }
      }
    }

    if (toPublish.length > 0) {
      const updateStartedAt = Date.now();
      await this.productRepository
        .createQueryBuilder()
        .update(Product)
        .set({
          status: ProductStatus.PUBLISHED,
          updatedAt: () => 'CURRENT_TIMESTAMP',
        })
        .where('id IN (:...ids)', { ids: toPublish })
        .execute();
      this.logger.debug(
        `publishMany update: ${toPublish.length} products in ${Date.now() - updateStartedAt}ms`,
      );

      // Never block the HTTP response on Redis — a hung queue caused CF 524s.
      void this.enqueueEmbeddingsForPublished(toPublish).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `publishMany embedding enqueue failed for ${toPublish.length} products: ${message}`,
        );
      });
    }

    this.logger.debug(
      `publishMany done: published=${publishedIds.length} failed=${failures.length} total=${Date.now() - startedAt}ms`,
    );

    return {
      publishedCount: publishedIds.length,
      failedCount: failures.length,
      publishedIds,
      failures,
    };
  }

  static readonly PUBLISHABLE_IDS_MAX = 2000;

  async findPublishableIdsForVendor(
    storeId: string,
    options: { search?: string } = {},
  ): Promise<{ ids: string[]; total: number }> {
    const hasShipping = await this.shippingOptionsService.hasShippingOptions(storeId);
    if (!hasShipping) {
      return { ids: [], total: 0 };
    }

    const search = options.search?.trim();
    const baseQb = this.createPublishableForVendorQuery(storeId, search);

    const countRow = await baseQb
      .clone()
      .select('COUNT(DISTINCT product.id)', 'cnt')
      .getRawOne<{ cnt?: string | number }>();
    const total = Number(countRow?.cnt ?? 0);
    if (total === 0) {
      return { ids: [], total: 0 };
    }

    const idRows = await baseQb
      .clone()
      .select('product.id', 'id')
      .orderBy('product.updatedAt', 'DESC')
      .addOrderBy('product.createdAt', 'DESC')
      .limit(ProductsService.PUBLISHABLE_IDS_MAX)
      .getRawMany<{ id: string }>();

    return {
      ids: idRows.map((row) => row.id),
      total,
    };
  }

  async findPublishableForVendor(
    storeId: string,
    options: { search?: string; page?: number; limit?: number } = {},
  ): Promise<PaginatedResponse<Product>> {
    const page = Math.max(options.page ?? 1, 1);
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);

    const hasShipping = await this.shippingOptionsService.hasShippingOptions(storeId);
    if (!hasShipping) {
      return this.emptyPaginatedResponse(page, limit);
    }

    const search = options.search?.trim();
    const baseQb = this.createPublishableForVendorQuery(storeId, search);

    const countRow = await baseQb
      .clone()
      .select('COUNT(DISTINCT product.id)', 'cnt')
      .getRawOne<{ cnt?: string | number }>();
    const total = Number(countRow?.cnt ?? 0);
    if (total === 0) {
      return this.emptyPaginatedResponse(page, limit);
    }

    const idRows = await baseQb
      .clone()
      .select('product.id', 'id')
      .orderBy('product.updatedAt', 'DESC')
      .addOrderBy('product.createdAt', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany<{ id: string }>();
    const pageIds = idRows.map((row) => row.id);
    if (pageIds.length === 0) {
      return {
        items: [],
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    }

    const items = await this.productRepository.find({
      where: { id: In(pageIds) },
      relations: ['images', 'variants', 'categoryRelation', 'petTypeRelation', 'brandRelation'],
    });
    const byId = new Map(items.map((product) => [product.id, product]));
    const orderedItems = pageIds
      .map((id) => byId.get(id))
      .filter((product): product is Product => Boolean(product));

    return {
      items: orderedItems,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * SQL checklist matching product-publish.validation.ts (shipping checked separately).
   */
  private createPublishableForVendorQuery(
    storeId: string,
    search?: string,
  ): SelectQueryBuilder<Product> {
    const qb = this.productRepository
      .createQueryBuilder('product')
      .where('product.store_id = :storeId', { storeId })
      .andWhere('product.status IN (:...statuses)', {
        statuses: [ProductStatus.DRAFT, ProductStatus.ARCHIVED],
      })
      .andWhere("NULLIF(BTRIM(product.name), '') IS NOT NULL")
      .andWhere('product.category_id IS NOT NULL')
      .andWhere('product.pet_type_id IS NOT NULL')
      .andWhere(
        `EXISTS (
          SELECT 1 FROM product_images pi
          WHERE pi.product_id = product.id
        )`,
      )
      .andWhere(
        `EXISTS (
          SELECT 1 FROM product_variants pv
          WHERE pv.product_id = product.id
            AND pv.deleted_at IS NULL
        )`,
      )
      .andWhere(
        `EXISTS (
          SELECT 1 FROM product_variants pv
          WHERE pv.product_id = product.id
            AND pv.deleted_at IS NULL
            AND (product.base_price + pv.price_adjustment) > 0
        )`,
      )
      .andWhere(
        `EXISTS (
          SELECT 1 FROM product_variants pv
          WHERE pv.product_id = product.id
            AND pv.deleted_at IS NULL
            AND pv.stock_quantity > 0
        )`,
      )
      .andWhere(
        `NOT EXISTS (
          SELECT 1 FROM product_variants pv
          WHERE pv.product_id = product.id
            AND pv.deleted_at IS NULL
            AND (product.base_price + pv.price_adjustment) < 0
        )`,
      );

    if (search) {
      qb.andWhere('product.name ILIKE :search', { search: `%${search}%` });
    }

    return qb;
  }

  // Update product
  async update(
    id: string,
    userId: string,
    updateProductDto: UpdateProductDto,
    role?: string,
  ): Promise<Product> {
    const product = await this.findOne(id);
    const previousStatus = product.status;

    await this.assertStoreAccess(userId, product.storeId, 'update products', true, role);

    // iss-0079 — a stored sell price of 0 is not a compare-at or a later campaign discount.
    if (updateProductDto.basePrice !== undefined) {
      assertPositiveSellPrice(Number(updateProductDto.basePrice));
    }

    const { categoryId, tagIds, petTypeId, brandId, category, tags, ...rest } = updateProductDto;
    const taxonomy = await this.resolveTaxonomyFields({
      category,
      categoryId,
      tags,
      tagIds,
      petTypeId,
      brandId,
    });

    if (rest.status === ProductStatus.PUBLISHED && product.status !== ProductStatus.PUBLISHED) {
      await this.assertPublishable(product);
    }

    // Apply rest fields (skip undefined so partial updates don't clear existing values)
    Object.assign(
      product,
      Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)),
    );

    // Apply taxonomy fields only if they are defined
    if (taxonomy.category !== undefined) {
      product.category = taxonomy.category;
    }
    if (taxonomy.categoryId !== undefined) {
      product.categoryId = taxonomy.categoryId;
    }
    if (taxonomy.categoryRelation !== undefined) {
      product.categoryRelation = taxonomy.categoryRelation;
    }
    if (taxonomy.tags !== undefined) {
      product.tags = taxonomy.tags;
    }
    if (taxonomy.taxonomyTags !== undefined) {
      product.taxonomyTags = taxonomy.taxonomyTags;
    }
    if (taxonomy.petTypeId !== undefined) {
      product.petTypeId = taxonomy.petTypeId;
    }
    if (taxonomy.petTypeRelation !== undefined) {
      product.petTypeRelation = taxonomy.petTypeRelation;
    }
    if (taxonomy.brandId !== undefined) {
      product.brandId = taxonomy.brandId;
    }
    if (taxonomy.brandRelation !== undefined) {
      product.brandRelation = taxonomy.brandRelation;
    }

    if (this.searchKeywordService) {
      await this.searchKeywordService.assignKeywordsToProduct(product);
    }

    const saved = await this.productRepository.save(product);

    if (this.shouldReembedAfterUpdate(previousStatus, saved, updateProductDto)) {
      await this.enqueueEmbeddingIfPublished(saved);
    }

    return this.findOne(saved.id);
  }

  // Delete product (soft delete)
  async remove(id: string, userId: string, role?: string): Promise<void> {
    const product = await this.findOne(id);

    await this.assertStoreAccess(userId, product.storeId, 'delete products', true, role);

    await this.productRepository.softDelete(id);
  }

  /** Public API soft-delete — product must belong to `:storeId` (404 otherwise). */
  async removeForPublicApi(productId: string, storeId: string, userId: string): Promise<void> {
    await this.findOneInStore(productId, storeId);
    await this.remove(productId, userId);
  }

  /**
   * Public API product list — store-scoped; includes draft/published/archived
   * unless `status` is set. Soft-deleted products are excluded by TypeORM.
   */
  async findAllForPublicApi(
    storeId: string,
    query: {
      page?: number;
      limit?: number;
      status?: ProductStatus;
      search?: string;
    } = {},
  ): Promise<PaginatedResponse<Product>> {
    return this.findAll(
      {
        storeId,
        page: query.page ?? 1,
        limit: query.limit ?? 20,
        status: query.status,
        search: query.search,
        allStatuses: true,
      },
      { skipSmartSearch: true },
    );
  }

  // Add variant to product
  async addVariant(
    productId: string,
    userId: string,
    createVariantDto: CreateVariantDto,
    role?: string,
  ): Promise<ProductVariant> {
    const product = await this.findOne(productId);

    await this.assertStoreAccess(userId, product.storeId, 'manage product variants', true, role);

    const effectivePrice =
      Number(product.basePrice ?? 0) + Number(createVariantDto.priceModifier ?? 0);
    assertPositiveSellPrice(effectivePrice);

    // Check SKU uniqueness
    const existingVariant = await this.variantRepository.findOne({
      where: { sku: createVariantDto.sku },
    });

    if (existingVariant) {
      throw new BadRequestException({
        code: 'SKU_EXISTS',
        message: 'SKU already exists',
      });
    }

    const { name, attributes, priceModifier, sku, stockQuantity, compareAtPrice, barcode } =
      createVariantDto;

    const variant = this.variantRepository.create({
      productId,
      sku,
      stockQuantity,
      priceAdjustment: priceModifier ?? 0,
      compareAtPrice: compareAtPrice ?? null,
      barcode: this.normalizeVariantBarcode(barcode),
      options: this.buildVariantOptions(name, attributes),
    });

    return this.variantRepository.save(variant);
  }

  // Update variant
  async updateVariant(
    variantId: string,
    userId: string,
    updateVariantDto: UpdateVariantDto,
    role?: string,
  ): Promise<ProductVariant> {
    const variant = await this.variantRepository.findOne({
      where: { id: variantId },
      relations: ['product'],
    });

    if (!variant) {
      throw new NotFoundException({
        code: 'VARIANT_NOT_FOUND',
        message: 'Variant not found',
      });
    }

    await this.assertStoreAccess(
      userId,
      variant.product.storeId,
      'manage product variants',
      true,
      role,
    );

    const { name, attributes, priceModifier, sku, stockQuantity, compareAtPrice, barcode } =
      updateVariantDto;

    if (sku !== undefined) {
      variant.sku = sku;
    }
    if (barcode !== undefined) {
      variant.barcode = this.normalizeVariantBarcode(barcode);
    }
    if (stockQuantity !== undefined) {
      variant.stockQuantity = stockQuantity;
    }
    if (priceModifier !== undefined) {
      assertPositiveSellPrice(Number(variant.product.basePrice ?? 0) + Number(priceModifier));
      variant.priceAdjustment = priceModifier;
    }
    if (compareAtPrice !== undefined) {
      variant.compareAtPrice = compareAtPrice;
    }
    if (name !== undefined || attributes !== undefined) {
      variant.options = this.buildVariantOptions(
        name ?? variant.options?.name,
        attributes ?? variant.options,
      );
    }

    return this.variantRepository.save(variant);
  }

  /** Product must belong to storeId; otherwise 404 (no cross-store leak). */
  async findOneInStore(productId: string, storeId: string): Promise<Product> {
    const product = await this.findOne(productId);
    if (product.storeId !== storeId) {
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product not found',
      });
    }
    return product;
  }

  /**
   * Public API product info update (names for taxonomy, like createWithVariants).
   * Does not accept stock/price/status. When `images` is sent, replaces the full
   * image set after downloading each source URL into object storage.
   */
  async updateProductForPublicApi(
    productId: string,
    storeId: string,
    userId: string,
    input: {
      name?: string;
      description?: string;
      warning?: string;
      expiryDate?: string;
      category?: string;
      tags?: string[];
      petType?: string;
      brand?: string;
      images?: string[];
      compareAtPrice?: number | null;
      listingKind?: ProductListingKind;
    },
  ): Promise<Product> {
    this.assertPublicPatchHasFields(input);
    await this.findOneInStore(productId, storeId);

    // Import before mutating so a bad image URL fails the whole PATCH.
    const storageImageUrls =
      input.images !== undefined
        ? await this.importProductImagesFromSourceUrls(input.images)
        : undefined;

    let categoryId: string | undefined;
    if (input.category !== undefined) {
      const category = await this.taxonomyService.getApprovedCategoryByName(input.category);
      categoryId = category.id;
    }

    let tagIds: string[] | undefined;
    if (input.tags !== undefined) {
      const tags = await this.taxonomyService.getApprovedTagsByNames(input.tags);
      tagIds = tags.map((tag) => tag.id);
    }

    let petTypeId: string | undefined;
    if (input.petType !== undefined) {
      const petType = await this.taxonomyService.getApprovedPetTypeByName(input.petType);
      petTypeId = petType.id;
    }

    let brandId: string | undefined;
    if (input.brand !== undefined) {
      const brand = await this.taxonomyService.getApprovedBrandByName(input.brand);
      brandId = brand.id;
    }

    const hasInfoFields = [
      input.name,
      input.description,
      input.warning,
      input.expiryDate,
      input.category,
      input.tags,
      input.petType,
      input.brand,
      input.compareAtPrice,
      input.listingKind,
    ].some((value) => value !== undefined);

    if (hasInfoFields) {
      await this.update(productId, userId, {
        name: input.name,
        description: input.description,
        warning: input.warning,
        expiryDate: input.expiryDate,
        categoryId,
        tagIds,
        petTypeId,
        brandId,
        compareAtPrice: input.compareAtPrice,
        listingKind: input.listingKind,
      });
    } else {
      await this.assertStoreAccess(userId, storeId, 'update products');
    }

    if (storageImageUrls !== undefined) {
      await this.replaceProductImagesWithStorageUrls(productId, storageImageUrls);
    }

    return this.findOne(productId);
  }

  /**
   * Public API variant stock / absolute price update.
   * price → priceAdjustment = price - product.basePrice (may be negative).
   */
  async updateVariantStockPriceForPublicApi(
    storeId: string,
    userId: string,
    input: {
      variantId?: string;
      sku?: string;
      productId?: string;
      stock?: number;
      price?: number;
      barcode?: string;
      compareAtPrice?: number | null;
    },
  ): Promise<ProductVariant> {
    if (
      input.stock === undefined &&
      input.price === undefined &&
      input.barcode === undefined &&
      input.compareAtPrice === undefined
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one of stock, price, barcode, or compareAtPrice is required',
      });
    }

    const variant = await this.findVariantInStoreForPublicApi(storeId, {
      variantId: input.variantId,
      sku: input.sku,
      productId: input.productId,
    });

    await this.assertStoreAccess(userId, storeId, 'manage product variants');

    if (input.stock !== undefined) {
      variant.stockQuantity = input.stock;
    }
    if (input.price !== undefined) {
      assertPositiveSellPrice(Number(input.price));
      const basePrice = Number(variant.product.basePrice ?? 0);
      variant.priceAdjustment = input.price - basePrice;
    }
    if (input.barcode !== undefined) {
      variant.barcode = this.normalizeVariantBarcode(input.barcode);
    }
    if (input.compareAtPrice !== undefined) {
      variant.compareAtPrice = input.compareAtPrice;
    }

    return this.variantRepository.save(variant);
  }

  private normalizeVariantBarcode(value: string | null | undefined): string | null {
    if (value === undefined || value === null) {
      return null;
    }
    const trimmed = value.trim();
    if (trimmed === '') {
      return null;
    }
    if (trimmed.length > MAX_VARIANT_BARCODE_LENGTH) {
      throw new BadRequestException({
        code: 'BARCODE_TOO_LONG',
        message: `Barcode must be at most ${MAX_VARIANT_BARCODE_LENGTH} characters`,
      });
    }
    return trimmed;
  }

  private assertPublicPatchHasFields(input: Record<string, unknown>): void {
    const hasField = Object.values(input).some((value) => value !== undefined);
    if (!hasField) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'At least one field is required',
      });
    }
  }

  private async findVariantInStoreForPublicApi(
    storeId: string,
    lookup: { variantId?: string; sku?: string; productId?: string },
  ): Promise<ProductVariant> {
    let variant: ProductVariant | null = null;

    if (lookup.variantId) {
      variant = await this.variantRepository.findOne({
        where: { id: lookup.variantId },
        relations: ['product'],
      });
    } else if (lookup.sku) {
      variant = await this.variantRepository.findOne({
        where: { sku: lookup.sku, product: { storeId } },
        relations: ['product'],
      });
    }

    if (!variant || variant.product?.storeId !== storeId) {
      throw new NotFoundException({
        code: 'VARIANT_NOT_FOUND',
        message: 'Variant not found',
      });
    }

    if (lookup.productId && variant.productId !== lookup.productId) {
      throw new NotFoundException({
        code: 'VARIANT_NOT_FOUND',
        message: 'Variant not found',
      });
    }

    return variant;
  }

  // Delete / retire variant
  async removeVariant(variantId: string, userId: string, role?: string): Promise<void> {
    const variant = await this.variantRepository.findOne({
      where: { id: variantId },
      relations: ['product'],
    });

    if (!variant || variant.retiredAt) {
      throw new NotFoundException({
        code: 'VARIANT_NOT_FOUND',
        message: 'Variant not found',
      });
    }

    await this.assertStoreAccess(
      userId,
      variant.product.storeId,
      'manage product variants',
      true,
      role,
    );
    await this.applyRemovals([variant]);
  }

  async getProductVariantSyncImpact(
    productId: string,
    userId: string,
    items: SyncVariantItem[],
    role?: string,
  ): Promise<ProductVariantSyncImpact> {
    const product = await this.findOne(productId);
    await this.assertStoreAccess(userId, product.storeId, 'manage product variants', true, role);

    if (!items.length) {
      throw new BadRequestException({
        code: 'VARIANTS_REQUIRED',
        message: 'At least one variant is required',
      });
    }

    const existingVariants = this.activeVariants(product.variants ?? []);
    const plan = this.classifySyncPlan(existingVariants, items);
    const blockers = await this.evaluateRemovalBlockers(plan.remove.map((variant) => variant.id));

    const removedVariants = plan.remove.map((variant) => {
      const flags = blockers.get(variant.id) ?? {
        hasOrders: false,
        hasOpenCarts: false,
        openCartCount: 0,
      };
      return {
        id: variant.id,
        sku: variant.sku,
        optionsJson: variant.options ? JSON.stringify(variant.options) : null,
        optionKey: this.variantOptionKey(variant.options ?? {}),
        reasons: this.reasonsFromFlags(flags),
        disposition: this.dispositionFromFlags(flags),
        openCartCount: flags.openCartCount,
      };
    });

    return {
      kept: plan.kept,
      new: plan.createCount,
      removed: plan.remove.length,
      blocked: false,
      removedVariants,
    };
  }

  async syncVariants(
    productId: string,
    userId: string,
    items: SyncVariantItem[],
    role?: string,
  ): Promise<ProductVariant[]> {
    const product = await this.findOne(productId);

    await this.assertStoreAccess(userId, product.storeId, 'manage product variants', true, role);

    if (!items.length) {
      throw new BadRequestException({
        code: 'VARIANTS_REQUIRED',
        message: 'At least one variant is required',
      });
    }

    const allVariants = await this.variantRepository.find({ where: { productId } });
    const activeVariants = this.activeVariants(allVariants);
    const plan = this.classifySyncPlan(activeVariants, items);

    const absolutePrices = items
      .map((item) => item.price)
      .filter((price): price is number => price !== undefined && Number.isFinite(price));
    const useAbsolutePrices = absolutePrices.length === items.length;
    let syncBasePrice = Number(product.basePrice ?? 0);

    if (useAbsolutePrices) {
      for (const price of absolutePrices) {
        assertPositiveSellPrice(price);
      }
      syncBasePrice = Math.min(...absolutePrices);
      if (Number(product.basePrice) !== syncBasePrice) {
        product.basePrice = syncBasePrice;
        await this.productRepository.save(product);
      }
    }

    const keepIds = new Set<string>();
    const savedVariants: ProductVariant[] = [];
    const optionOrder = optionOrderFromItems(
      items.map((item) => ({ attributes: item.attributes })),
    );
    product.metadata = {
      ...(product.metadata ?? {}),
      variantOptionOrder: optionOrder,
    };
    await this.productRepository.save(product);

    for (const item of items) {
      const sku = item.sku.trim();
      if (!sku || sku.length > 100) {
        throw new BadRequestException({
          code: 'SKU_TOO_LONG',
          message: 'SKU must be between 1 and 100 characters',
        });
      }

      const options = this.buildVariantOptions(undefined, item.attributes);
      const optionKey = this.variantOptionKey(options);
      const priceAdjustment = useAbsolutePrices
        ? Number(item.price) - syncBasePrice
        : (item.priceModifier ?? 0);
      if (!useAbsolutePrices) {
        assertPositiveSellPrice(syncBasePrice + priceAdjustment);
      }

      let variant: ProductVariant | undefined = item.id
        ? allVariants.find((existing) => existing.id === item.id)
        : activeVariants.find((existing) => this.variantOptionKey(existing.options) === optionKey);

      if (!variant) {
        variant = allVariants.find(
          (existing) =>
            !!existing.retiredAt && this.variantOptionKey(existing.options) === optionKey,
        );
      }

      if (variant) {
        variant.sku = sku;
        variant.stockQuantity = item.stockQuantity;
        variant.priceAdjustment = priceAdjustment;
        if (item.compareAtPrice !== undefined) {
          variant.compareAtPrice = item.compareAtPrice;
        }
        if (item.barcode !== undefined) {
          variant.barcode = this.normalizeVariantBarcode(item.barcode);
        }
        variant.options = options;
        variant.retiredAt = null;
        savedVariants.push(await this.variantRepository.save(variant));
        keepIds.add(variant.id);
        continue;
      }

      const duplicateSku = await this.variantRepository.findOne({
        where: { sku, productId },
      });
      if (duplicateSku) {
        throw new BadRequestException({
          code: 'SKU_EXISTS',
          message: `SKU "${sku}" is already in use`,
        });
      }

      const created = this.variantRepository.create({
        productId,
        sku,
        stockQuantity: item.stockQuantity,
        priceAdjustment,
        compareAtPrice: item.compareAtPrice ?? null,
        barcode: item.barcode !== undefined ? this.normalizeVariantBarcode(item.barcode) : null,
        options,
        retiredAt: null,
      });
      const saved = await this.variantRepository.save(created);
      savedVariants.push(saved);
      keepIds.add(saved.id);
    }

    const toRemove = plan.remove.filter((existing) => !keepIds.has(existing.id));
    await this.applyRemovals(toRemove);

    return savedVariants;
  }

  private activeVariants(variants: ProductVariant[]): ProductVariant[] {
    return variants.filter((variant) => !variant.retiredAt);
  }

  private classifySyncPlan(
    existingVariants: ProductVariant[],
    items: SyncVariantItem[],
  ): { kept: number; createCount: number; remove: ProductVariant[] } {
    const keepIds = new Set<string>();
    let kept = 0;
    let createCount = 0;

    for (const item of items) {
      const options = this.buildVariantOptions(undefined, item.attributes);
      const optionKey = this.variantOptionKey(options);

      const match = item.id
        ? existingVariants.find((existing) => existing.id === item.id)
        : existingVariants.find(
            (existing) => this.variantOptionKey(existing.options) === optionKey,
          );

      if (match) {
        keepIds.add(match.id);
        kept += 1;
      } else {
        createCount += 1;
      }
    }

    return {
      kept,
      createCount,
      remove: existingVariants.filter((existing) => !keepIds.has(existing.id)),
    };
  }

  private async evaluateRemovalBlockers(
    variantIds: string[],
  ): Promise<Map<string, VariantRemovalBlockerFlags>> {
    const blockers = new Map<string, VariantRemovalBlockerFlags>();
    for (const variantId of variantIds) {
      blockers.set(variantId, { hasOrders: false, hasOpenCarts: false, openCartCount: 0 });
    }

    if (!variantIds.length) {
      return blockers;
    }

    const [orderRefs, cartRefs] = await Promise.all([
      this.orderItemRepository.find({
        where: { variantId: In(variantIds) },
        select: ['variantId'],
      }),
      this.cartItemRepository.find({
        where: { variantId: In(variantIds) },
        select: ['variantId'],
      }),
    ]);

    for (const row of orderRefs) {
      const flags = blockers.get(row.variantId);
      if (flags) {
        flags.hasOrders = true;
      }
    }

    for (const row of cartRefs) {
      const flags = blockers.get(row.variantId);
      if (flags) {
        flags.hasOpenCarts = true;
        flags.openCartCount += 1;
      }
    }

    return blockers;
  }

  private reasonsFromFlags(flags: VariantRemovalBlockerFlags): VariantRemovalBlockReason[] {
    const reasons: VariantRemovalBlockReason[] = [];
    if (flags.hasOrders) {
      reasons.push(VariantRemovalBlockReason.HAS_ORDERS);
    }
    if (flags.hasOpenCarts) {
      reasons.push(VariantRemovalBlockReason.HAS_OPEN_CARTS);
    }
    return reasons;
  }

  private dispositionFromFlags(flags: VariantRemovalBlockerFlags): VariantRemovalDisposition {
    if (flags.hasOrders) {
      return VariantRemovalDisposition.RETIRE;
    }
    if (flags.hasOpenCarts) {
      return VariantRemovalDisposition.CLEAR_CART_AND_DELETE;
    }
    return VariantRemovalDisposition.DELETE;
  }

  /** Clear cart lines, then soft-delete unreferenced SKUs or retire sold ones. */
  private async applyRemovals(variants: ProductVariant[]): Promise<void> {
    if (!variants.length) {
      return;
    }

    const variantIds = variants.map((variant) => variant.id);
    const blockers = await this.evaluateRemovalBlockers(variantIds);

    const withCarts = variants.filter((variant) => blockers.get(variant.id)?.hasOpenCarts);
    if (withCarts.length) {
      await this.cartItemRepository.delete({
        variantId: In(withCarts.map((variant) => variant.id)),
      });
    }

    const now = new Date();
    for (const variant of variants) {
      const flags = blockers.get(variant.id) ?? {
        hasOrders: false,
        hasOpenCarts: false,
        openCartCount: 0,
      };
      if (flags.hasOrders) {
        variant.retiredAt = now;
        await this.variantRepository.save(variant);
      } else {
        await this.variantRepository.softDelete(variant.id);
      }
    }
  }

  private variantOptionKey(options: Record<string, string>): string {
    return Object.entries(options)
      .filter(([key]) => key !== 'name')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}:${value}`)
      .join('|');
  }

  private buildVariantOptions(
    name?: string,
    attributes?: Record<string, any>,
  ): Record<string, string> {
    const options: Record<string, string> = {};

    if (attributes) {
      for (const [key, value] of Object.entries(attributes)) {
        if (key !== 'name' && value != null) {
          options[key] = String(value);
        }
      }
    }

    if (name) {
      options.name = name;
    }

    return options;
  }

  // Add image to product
  async addImage(
    productId: string,
    userId: string,
    imageUrl: string,
    sortOrder: number = 0,
    altText?: string,
    isThumbnail?: boolean,
    role?: string,
  ): Promise<ProductImage> {
    const product = await this.findOne(productId);

    await this.assertStoreAccess(userId, product.storeId, 'manage product images', true, role);

    const existingImages = await this.imageRepository.find({
      where: { productId },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const hasThumbnail = existingImages.some((img) => img.isThumbnail);
    const shouldBeThumbnail = isThumbnail === true || existingImages.length === 0 || !hasThumbnail;

    if (shouldBeThumbnail && isThumbnail !== false) {
      await this.clearThumbnails(productId);
    }

    const image = this.imageRepository.create({
      productId,
      url: imageUrl,
      sortOrder,
      altText: altText ?? null,
      isThumbnail: shouldBeThumbnail && isThumbnail !== false,
    });

    const saved = await this.imageRepository.save(image);
    await this.ensureThumbnail(productId);
    return this.imageRepository.findOneOrFail({ where: { id: saved.id } });
  }

  // Update image
  async updateImage(
    imageId: string,
    userId: string,
    updates: { sortOrder?: number; altText?: string; isThumbnail?: boolean },
    role?: string,
  ): Promise<ProductImage> {
    const image = await this.imageRepository.findOne({
      where: { id: imageId },
      relations: ['product'],
    });

    if (!image) {
      throw new NotFoundException({
        code: 'IMAGE_NOT_FOUND',
        message: 'Image not found',
      });
    }

    await this.assertStoreAccess(
      userId,
      image.product.storeId,
      'manage product images',
      true,
      role,
    );

    if (updates.sortOrder !== undefined) {
      image.sortOrder = updates.sortOrder;
    }
    if (updates.altText !== undefined) {
      image.altText = updates.altText;
    }
    if (updates.isThumbnail === true) {
      await this.clearThumbnails(image.productId, imageId);
      image.isThumbnail = true;
    } else if (updates.isThumbnail === false) {
      image.isThumbnail = false;
    }

    const saved = await this.imageRepository.save(image);
    await this.ensureThumbnail(image.productId);
    return this.imageRepository.findOneOrFail({ where: { id: saved.id } });
  }

  async setProductThumbnail(
    productId: string,
    imageId: string,
    userId: string,
    role?: string,
  ): Promise<ProductImage> {
    const product = await this.findOne(productId);

    await this.assertStoreAccess(userId, product.storeId, 'manage product images', true, role);

    const image = await this.imageRepository.findOne({
      where: { id: imageId, productId },
    });

    if (!image) {
      throw new NotFoundException({
        code: 'IMAGE_NOT_FOUND',
        message: 'Image not found for this product',
      });
    }

    await this.clearThumbnails(productId, imageId);
    image.isThumbnail = true;
    return this.imageRepository.save(image);
  }

  // Reorder images (persist sequential sortOrder from the given id order)
  async reorderImages(
    productId: string,
    userId: string,
    imageIds: string[],
    role?: string,
  ): Promise<ProductImage[]> {
    const product = await this.findOne(productId);

    await this.assertStoreAccess(userId, product.storeId, 'manage product images', true, role);

    const images = await this.imageRepository.find({ where: { productId } });
    const validIds = new Set(images.map((img) => img.id));
    for (const id of imageIds) {
      if (!validIds.has(id)) {
        throw new NotFoundException({
          code: 'IMAGE_NOT_FOUND',
          message: 'Image not found for this product',
        });
      }
    }

    await this.imageRepository.manager.transaction(async (manager) => {
      await Promise.all(
        imageIds.map((id, index) =>
          manager.update(ProductImage, { id, productId }, { sortOrder: index }),
        ),
      );
    });

    return this.imageRepository.find({
      where: { productId },
      order: { sortOrder: 'ASC', createdAt: 'ASC', id: 'ASC' },
    });
  }

  // Delete image
  async removeImage(imageId: string, userId: string, role?: string): Promise<void> {
    const image = await this.imageRepository.findOne({
      where: { id: imageId },
      relations: ['product'],
    });

    if (!image) {
      throw new NotFoundException({
        code: 'IMAGE_NOT_FOUND',
        message: 'Image not found',
      });
    }

    await this.assertStoreAccess(
      userId,
      image.product.storeId,
      'manage product images',
      true,
      role,
    );

    const productId = image.productId;
    const wasThumbnail = image.isThumbnail;

    await this.imageRepository.delete(imageId);

    if (wasThumbnail) {
      await this.ensureThumbnail(productId);
    }
  }

  /**
   * Download each source URL into the products folder and return storage URLs only.
   * Source URLs are never persisted. Empty/undefined → [].
   */
  private async importProductImagesFromSourceUrls(sourceUrls?: string[]): Promise<string[]> {
    if (!sourceUrls?.length) {
      return [];
    }

    if (sourceUrls.length > PUBLIC_API_MAX_PRODUCT_IMAGES) {
      throw new BadRequestException({
        code: 'TOO_MANY_IMAGES',
        message: `At most ${PUBLIC_API_MAX_PRODUCT_IMAGES} images are allowed`,
      });
    }

    const storageUrls: string[] = [];
    for (const sourceUrl of sourceUrls) {
      const uploaded = await this.storageService.importImageFromUrl(sourceUrl.trim(), 'products');
      storageUrls.push(uploaded.url);
    }
    return storageUrls;
  }

  /** Replace all product_images rows with the given storage URLs (first = thumbnail). */
  private async replaceProductImagesWithStorageUrls(
    productId: string,
    storageUrls: string[],
  ): Promise<void> {
    await this.imageRepository.manager.transaction(async (manager) => {
      await manager.delete(ProductImage, { productId });
      for (let index = 0; index < storageUrls.length; index++) {
        await manager.save(
          manager.create(ProductImage, {
            productId,
            url: storageUrls[index],
            sortOrder: index,
            altText: null,
            isThumbnail: index === 0,
          }),
        );
      }
    });
  }

  private async clearThumbnails(productId: string, exceptImageId?: string): Promise<void> {
    const qb = this.imageRepository
      .createQueryBuilder()
      .update(ProductImage)
      .set({ isThumbnail: false })
      .where('product_id = :productId', { productId })
      .andWhere('is_thumbnail = true');

    if (exceptImageId) {
      qb.andWhere('id != :exceptImageId', { exceptImageId });
    }

    await qb.execute();
  }

  private async ensureThumbnail(productId: string): Promise<void> {
    const images = await this.imageRepository.find({
      where: { productId },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });

    if (images.length === 0) {
      return;
    }

    const hasThumbnail = images.some((img) => img.isThumbnail);
    if (hasThumbnail) {
      return;
    }

    images[0].isThumbnail = true;
    await this.imageRepository.save(images[0]);
  }
}
