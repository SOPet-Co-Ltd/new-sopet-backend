import {
  generateAutoTags,
  mergeBlogKeywords,
  normalizeBlogFaqs,
  normalizeManualTags,
} from './blog-seo.util';

describe('blog-seo.util', () => {
  it('normalizes manual tags with dedupe and max count', () => {
    expect(normalizeManualTags(['  ยาหมัด ', 'ยาหมัด', 'สุนัข', ''])).toEqual(['ยาหมัด', 'สุนัข']);
  });

  it('generates auto tags from headings and skips manual duplicates', () => {
    const auto = generateAutoTags(
      ['ยาหมัด'],
      'ยาหมัดสำหรับสุนัข',
      'คำแนะนำ',
      '## วิธีใช้\n### ข้อควรระวัง',
    );

    expect(auto).toContain('วิธีใช้');
    expect(auto).toContain('ข้อควรระวัง');
    expect(auto).toContain('คำแนะนำ');
    expect(auto).not.toContain('ยาหมัด');
  });

  it('merges manual and auto tags uniquely', () => {
    expect(mergeBlogKeywords(['ยาหมัด'], ['สุนัข', 'ยาหมัด'])).toEqual(['ยาหมัด', 'สุนัข']);
  });

  it('drops empty FAQ rows', () => {
    expect(
      normalizeBlogFaqs([
        { question: '  Q1 ', answer: ' A1 ' },
        { question: ' ', answer: 'x' },
      ]),
    ).toEqual([{ question: 'Q1', answer: 'A1' }]);
  });
});
