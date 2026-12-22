const FILLER_WORDS = new Set(['ราคาถูก', 'ส่งฟรี', 'ฟรี', 'ของแท้', 'cheap', 'free']);

export const SEARCH_KEYWORD_LEARN_SESSION_THRESHOLD = 5;
export const SEARCH_KEYWORD_LEARN_MAX_PER_PRODUCT = 15;
export const SEARCH_KEYWORD_LEARN_MAX_WORDS = 6;
export const SEARCH_KEYWORD_LEARN_MAX_CHARS = 40;

export type SearchKeywordSignalSource = 'product_view' | 'add_to_cart' | 'zero_result_followup';

export function normalizeSearchQueryForLearning(raw: string): string | null {
  let normalized = raw.trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return null;
  }

  normalized = normalized.replace(/[A-Za-z]+/g, (match) => match.toLowerCase());

  const words = normalized
    .split(' ')
    .filter((word) => word && !FILLER_WORDS.has(word) && !FILLER_WORDS.has(word.toLowerCase()));

  normalized = words.join(' ').trim();
  if (!normalized) {
    return null;
  }

  if (words.length > SEARCH_KEYWORD_LEARN_MAX_WORDS) {
    return null;
  }

  if (normalized.length > SEARCH_KEYWORD_LEARN_MAX_CHARS) {
    return null;
  }

  if (/[<>;]/.test(normalized)) {
    return null;
  }

  return normalized;
}

export function isQueryRedundantWithProductName(query: string, productName: string): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedName = productName.trim().toLowerCase();
  if (!normalizedQuery || !normalizedName) {
    return false;
  }

  return normalizedName.includes(normalizedQuery);
}
