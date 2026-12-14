export type SearchKeywordRuleLike = {
  keyword: string;
  matchTerms: string[];
  isActive: boolean;
};

const LATIN_TERM_PATTERN = /^[a-z0-9][a-z0-9\s\-+./]*$/i;

export function buildProductSearchText(input: {
  name: string;
  description?: string | null;
  brandName?: string | null;
}): string {
  return [input.name, input.description, input.brandName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(' ')
    .trim();
}

export function termMatchesProductText(term: string, productText: string): boolean {
  const trimmedTerm = term.trim();
  if (!trimmedTerm) {
    return false;
  }

  const haystack = productText;
  const needle = trimmedTerm;

  if (LATIN_TERM_PATTERN.test(trimmedTerm)) {
    const escaped = trimmedTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
    return re.test(haystack);
  }

  return haystack.includes(needle);
}

export function computeAutoKeywords(productText: string, rules: SearchKeywordRuleLike[]): string[] {
  const matched = new Set<string>();

  for (const rule of rules) {
    if (!rule.isActive) {
      continue;
    }

    const terms = [rule.keyword, ...rule.matchTerms];
    for (const term of terms) {
      if (termMatchesProductText(term, productText)) {
        matched.add(rule.keyword);
        break;
      }
    }
  }

  return [...matched].sort((a, b) => a.localeCompare(b, 'th'));
}

export function mergeEffectiveKeywords(input: {
  autoKeywords: string[];
  manualAdditions: string[];
  learnedKeywords?: string[];
  excluded: string[];
  allowedKeywords?: Set<string>;
}): string[] {
  const excluded = new Set(input.excluded.map((k) => k.trim()).filter(Boolean));
  const merged = new Set<string>();

  for (const keyword of input.autoKeywords) {
    if (!excluded.has(keyword)) {
      merged.add(keyword);
    }
  }

  for (const keyword of input.learnedKeywords ?? []) {
    const trimmed = keyword.trim();
    if (trimmed && !excluded.has(trimmed)) {
      merged.add(trimmed);
    }
  }

  for (const keyword of input.manualAdditions) {
    const trimmed = keyword.trim();
    if (!trimmed || excluded.has(trimmed)) {
      continue;
    }
    if (input.allowedKeywords && !input.allowedKeywords.has(trimmed)) {
      continue;
    }
    merged.add(trimmed);
  }

  return [...merged].sort((a, b) => a.localeCompare(b, 'th'));
}

/** Match when the customer query contains a stored search keyword. */
export function productSearchKeywordsMatchSql(alias: string, queryParam: string): string {
  return `EXISTS (SELECT 1 FROM unnest(${alias}.search_keywords) AS kw WHERE ${queryParam} ILIKE '%' || kw || '%')`;
}

export function diffManualFromDesired(input: {
  desiredKeywords: string[];
  autoKeywords: string[];
  previousManual: string[];
  previousExcluded: string[];
  allowedKeywords: Set<string>;
}): { manual: string[]; excluded: string[] } {
  const autoSet = new Set(input.autoKeywords);
  const desired = new Set(
    input.desiredKeywords.filter((k) => input.allowedKeywords.has(k.trim())).map((k) => k.trim()),
  );

  const manual = [...desired]
    .filter((k) => !autoSet.has(k))
    .sort((a, b) => a.localeCompare(b, 'th'));

  const excluded = [...input.autoKeywords]
    .filter((k) => !desired.has(k))
    .concat(input.previousExcluded.filter((k) => !desired.has(k) && autoSet.has(k)))
    .filter((k, index, arr) => arr.indexOf(k) === index)
    .sort((a, b) => a.localeCompare(b, 'th'));

  return { manual, excluded };
}

export function diffProductKeywordsFromDesired(input: {
  desiredKeywords: string[];
  autoKeywords: string[];
  learnedKeywords: string[];
  previousManual: string[];
  previousExcluded: string[];
  allowedKeywords: Set<string>;
}): { manual: string[]; excluded: string[] } {
  const autoSet = new Set(input.autoKeywords);
  const learnedSet = new Set(input.learnedKeywords);
  const desired = new Set(
    input.desiredKeywords
      .map((k) => k.trim())
      .filter((k) => k && (input.allowedKeywords.has(k) || learnedSet.has(k))),
  );

  const manual = [...desired]
    .filter((k) => input.allowedKeywords.has(k) && !autoSet.has(k))
    .sort((a, b) => a.localeCompare(b, 'th'));

  const excluded = [
    ...input.autoKeywords.filter((k) => !desired.has(k)),
    ...input.learnedKeywords.filter((k) => !desired.has(k)),
    ...input.previousExcluded.filter(
      (k) => !desired.has(k) && (autoSet.has(k) || learnedSet.has(k)),
    ),
  ]
    .filter((k, index, arr) => arr.indexOf(k) === index)
    .sort((a, b) => a.localeCompare(b, 'th'));

  return { manual, excluded };
}
