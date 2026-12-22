import {
  computeAutoKeywords,
  mergeEffectiveKeywords,
  termMatchesProductText,
  diffManualFromDesired,
  diffProductKeywordsFromDesired,
} from './search-keyword-match.util';

describe('search-keyword-match.util', () => {
  const tickRule = {
    keyword: 'ยาเห็บ',
    matchTerms: ['nexgard', 'bravecto', 'tick', 'เห็บ'],
    isActive: true,
  };

  it('assigns ยาเห็บ when product name contains Bravecto', () => {
    const auto = computeAutoKeywords('Bravecto 2 เดือน', [tickRule]);
    expect(auto).toEqual(['ยาเห็บ']);
  });

  it('matches Thai phrase as substring inside longer description', () => {
    expect(termMatchesProductText('เห็บ', 'ยาป้องกันเห็บหมัดสำหรับสุนัข')).toBe(true);
    const auto = computeAutoKeywords('ยาป้องกันเห็บหมัดสำหรับสุนัข', [tickRule]);
    expect(auto).toEqual(['ยาเห็บ']);
  });

  it('does not match tick inside ticket (English word boundary)', () => {
    expect(termMatchesProductText('tick', 'Support ticket for refund')).toBe(false);
    const auto = computeAutoKeywords('Support ticket for refund', [tickRule]);
    expect(auto).toEqual([]);
  });

  it('keeps admin removal after recompute', () => {
    const auto = ['ยาเห็บ'];
    const merged = mergeEffectiveKeywords({
      autoKeywords: auto,
      manualAdditions: [],
      excluded: ['ยาเห็บ'],
    });
    expect(merged).toEqual([]);
  });

  it('keeps admin addition after recompute', () => {
    const allowed = new Set(['ยาเห็บ', 'ยาหมัด']);
    const merged = mergeEffectiveKeywords({
      autoKeywords: [],
      manualAdditions: ['ยาหมัด'],
      excluded: [],
      allowedKeywords: allowed,
    });
    expect(merged).toEqual(['ยาหมัด']);
  });

  it('merges learned keywords unless excluded', () => {
    const merged = mergeEffectiveKeywords({
      autoKeywords: ['ยาเห็บ'],
      manualAdditions: [],
      learnedKeywords: ['อาหารแมวสูงวัย'],
      excluded: [],
    });
    expect(merged).toEqual(['ยาเห็บ', 'อาหารแมวสูงวัย']);
  });

  it('allows admin to exclude a learned keyword', () => {
    const merged = mergeEffectiveKeywords({
      autoKeywords: [],
      manualAdditions: [],
      learnedKeywords: ['อาหารแมวสูงวัย'],
      excluded: ['อาหารแมวสูงวัย'],
    });
    expect(merged).toEqual([]);
  });

  it('derives exclusions for learned keywords from admin desired set', () => {
    const { manual, excluded } = diffProductKeywordsFromDesired({
      desiredKeywords: [],
      autoKeywords: ['ยาเห็บ'],
      learnedKeywords: ['อาหารแมวสูงวัย'],
      previousManual: [],
      previousExcluded: [],
      allowedKeywords: new Set(['ยาเห็บ', 'ยาหมัด']),
    });
    expect(manual).toEqual([]);
    expect(excluded).toEqual(['ยาเห็บ', 'อาหารแมวสูงวัย']);
  });

  it('derives manual additions and exclusions from admin desired set', () => {
    const allowed = new Set(['ยาเห็บ', 'ยาหมัด']);
    const { manual, excluded } = diffManualFromDesired({
      desiredKeywords: ['ยาหมัด'],
      autoKeywords: ['ยาเห็บ'],
      previousManual: [],
      previousExcluded: [],
      allowedKeywords: allowed,
    });
    expect(manual).toEqual(['ยาหมัด']);
    expect(excluded).toEqual(['ยาเห็บ']);
  });
});
