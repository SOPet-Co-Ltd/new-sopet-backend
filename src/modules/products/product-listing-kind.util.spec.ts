import { ProductListingKind } from '../../database/entities/product.entity';
import {
  applyPublicListingKindFilter,
  isPublicRecommendationListingProduct,
} from './product-listing-kind.util';

describe('product-listing-kind.util', () => {
  it('applies normal-only filter by default when browsing without search', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', {});
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('product.listingKind = :normalListingKind', {
      normalListingKind: ProductListingKind.NORMAL,
    });
  });

  it('skips filter when search is provided so special products stay searchable', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', { search: 'dog food' });
    expect(queryBuilder.andWhere).not.toHaveBeenCalled();
  });

  it('skips filter when includeSpecial is true (e.g. sitemap/SEO)', () => {
    const queryBuilder = { andWhere: jest.fn() };
    applyPublicListingKindFilter(queryBuilder as never, 'product', { includeSpecial: true });
    expect(queryBuilder.andWhere).not.toHaveBeenCalled();
  });

  it('applies explicit listingKind filter when requested', () => {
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
