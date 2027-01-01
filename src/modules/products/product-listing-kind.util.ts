import { SelectQueryBuilder } from 'typeorm';
import { Product, ProductListingKind } from '../../database/entities/product.entity';

export function applyPublicListingKindFilter(
  queryBuilder: SelectQueryBuilder<Product>,
  alias: string,
  options: { listingKind?: ProductListingKind; allStatuses?: boolean },
): void {
  if (options.allStatuses || !options.listingKind) {
    return;
  }
  queryBuilder.andWhere(`${alias}.listingKind = :listingKind`, {
    listingKind: options.listingKind,
  });
}

export function isPublicRecommendationListingProduct(
  product: Partial<Pick<Product, 'listingKind'>>,
): boolean {
  return (product.listingKind ?? ProductListingKind.NORMAL) === ProductListingKind.NORMAL;
}
