import { ProductListingKind } from '../../database/entities/product.entity';
import {
  applyPublicListingKindFilter,
  isPublicRecommendationListingProduct,
} from './product-listing-kind.util';

describe('product-listing-kind.util', () => {
  it('skips listingKind filter by default so special products stay in public listings and sitemap', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', {});
    expect(queryBuilder.andWhere).not.toHaveBeenCalled();
  });

  it('applies normal-only filter when listingKind is explicitly requested', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', {
      listingKind: ProductListingKind.NORMAL,
    });
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('product.listingKind = :listingKind', {
      listingKind: ProductListingKind.NORMAL,
    });
  });

  it('skips filter for vendor allStatuses listings even if listingKind is set', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', {
      allStatuses: true,
      listingKind: ProductListingKind.NORMAL,
    });
    expect(queryBuilder.andWhere).not.toHaveBeenCalled();
  });

  it('identifies recommendation-eligible products', () => {
    expect(isPublicRecommendationListingProduct({ listingKind: ProductListingKind.NORMAL })).toBe(
      true,
    );
    expect(isPublicRecommendationListingProduct({ listingKind: ProductListingKind.SPECIAL })).toBe(
      false,
    );
  });
});
