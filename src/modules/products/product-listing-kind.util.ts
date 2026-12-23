import { SelectQueryBuilder } from 'typeorm';
import { Product, ProductListingKind } from '../../database/entities/product.entity';

export function applyPublicListingKindFilter(
  queryBuilder: SelectQueryBuilder<Product>,
  alias: string,
  options: { search?: string; allStatuses?: boolean },
): void {
  if (options.allStatuses) {
    return;
  }
  if (options.search?.trim()) {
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
