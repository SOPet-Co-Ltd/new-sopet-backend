import { SelectQueryBuilder } from 'typeorm';
import { Product, ProductListingKind } from '../../database/entities/product.entity';

export function applyPublicListingKindFilter(
  queryBuilder: SelectQueryBuilder<Product>,
  alias: string,
  options: {
    search?: string;
    listingKind?: ProductListingKind;
    allStatuses?: boolean;
    includeSpecial?: boolean;
  },
): void {
  if (options.allStatuses) {
    return;
  }
  if (options.listingKind) {
    queryBuilder.andWhere(`${alias}.listingKind = :listingKind`, {
      listingKind: options.listingKind,
    });
    return;
  }
  if (options.includeSpecial || options.search?.trim()) {
    return;
  }
  queryBuilder.andWhere(`${alias}.listingKind = :normalListingKind`, {
    normalListingKind: ProductListingKind.NORMAL,
  });
}

export function isPublicRecommendationListingProduct(
  product: Partial<Pick<Product, 'listingKind'>>,
): boolean {
  return (product.listingKind ?? ProductListingKind.NORMAL) === ProductListingKind.NORMAL;
}
