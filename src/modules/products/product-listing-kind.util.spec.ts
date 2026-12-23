import { ProductListingKind } from '../../database/entities/product.entity';
import {
  applyPublicListingKindFilter,
  isPublicRecommendationListingProduct,
} from './product-listing-kind.util';

describe('product-listing-kind.util', () => {
  it('applies normal-only filter when browsing without search', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', {});
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('product.listingKind = :normalListingKind', {
      normalListingKind: ProductListingKind.NORMAL,
    });
  });

  it('skips filter when search is provided', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', { search: 'dog food' });
    expect(queryBuilder.andWhere).not.toHaveBeenCalled();
  });

  it('skips filter for vendor allStatuses listings', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', { allStatuses: true });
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
