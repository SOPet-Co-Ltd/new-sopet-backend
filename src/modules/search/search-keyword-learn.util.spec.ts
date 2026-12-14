import {
  isQueryRedundantWithProductName,
  normalizeSearchQueryForLearning,
} from './search-keyword-learn.util';

describe('search-keyword-learn.util', () => {
  it('strips filler words and normalizes latin', () => {
    expect(normalizeSearchQueryForLearning('Royal Canin ราคาถูก ส่งฟรี')).toBe('royal canin');
  });

  it('rejects queries longer than six words', () => {
    expect(normalizeSearchQueryForLearning('one two three four five six seven')).toBeNull();
  });

  it('detects query already inside product name', () => {
    expect(isQueryRedundantWithProductName('indoor', 'Royal Canin Indoor 7+')).toBe(true);
    expect(isQueryRedundantWithProductName('อาหารแมวสูงวัย', 'Royal Canin Indoor 7+')).toBe(false);
  });
});
