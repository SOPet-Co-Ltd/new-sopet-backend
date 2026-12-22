export const BLOG_DEFAULT_AUTHOR_NAME = 'Sopet';
export const MAX_BLOG_MANUAL_TAGS = 10;
export const MAX_BLOG_TAG_LENGTH = 40;
export const MAX_BLOG_AUTO_TAGS = 8;
export const MAX_BLOG_SEO_TITLE_LENGTH = 70;
export const MAX_BLOG_SEO_DESCRIPTION_LENGTH = 160;
export const MAX_BLOG_FAQ_ITEMS = 8;
export const MAX_BLOG_FAQ_QUESTION_LENGTH = 200;
export const MAX_BLOG_FAQ_ANSWER_LENGTH = 500;
export const MAX_BLOG_RELATED_LINKS = 6;

export type BlogFaqRecord = {
  question: string;
  answer: string;
};

export type BlogRelatedLinkRecord = {
  type: 'blog' | 'product';
  targetId: string;
};

const MARKDOWN_HEADING_PATTERN = /^#{2,3}\s+(.+)$/gm;

export function normalizeBlogTag(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function assertManualTagsValid(tags: string[] | undefined): void {
  if (!tags?.length) {
    return;
  }

  if (tags.length > MAX_BLOG_MANUAL_TAGS) {
    throw new Error('BLOG_TAGS_TOO_MANY');
  }

  for (const raw of tags) {
    const tag = normalizeBlogTag(raw);
    if (!tag) {
      throw new Error('BLOG_TAG_EMPTY');
    }
    if (tag.length > MAX_BLOG_TAG_LENGTH) {
      throw new Error('BLOG_TAG_TOO_LONG');
    }
  }
}

export function normalizeManualTags(tags: string[] | undefined): string[] {
  if (!tags?.length) {
    return [];
  }

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const raw of tags) {
    const tag = normalizeBlogTag(raw);
    if (!tag || tag.length > MAX_BLOG_TAG_LENGTH) {
      continue;
    }
    const key = tag.toLocaleLowerCase('th-TH');
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push(tag);
    if (normalized.length >= MAX_BLOG_MANUAL_TAGS) {
      break;
    }
  }

  return normalized;
}

export function extractAutoTagCandidates(
  title: string,
  excerpt: string,
  bodyMarkdown: string,
): string[] {
  const candidates: string[] = [];

  const headingPattern = new RegExp(MARKDOWN_HEADING_PATTERN.source, 'gm');
  let match: RegExpExecArray | null;
  while ((match = headingPattern.exec(bodyMarkdown)) !== null) {
    const heading = normalizeBlogTag(match[1] ?? '');
    if (heading) {
      candidates.push(heading);
    }
  }

  const trimmedTitle = normalizeBlogTag(title);
  if (trimmedTitle.length >= 2 && trimmedTitle.length <= MAX_BLOG_TAG_LENGTH) {
    candidates.push(trimmedTitle);
  }

  const trimmedExcerpt = normalizeBlogTag(excerpt);
  if (trimmedExcerpt.length >= 2 && trimmedExcerpt.length <= MAX_BLOG_TAG_LENGTH) {
    candidates.push(trimmedExcerpt);
  }

  return candidates;
}

export function generateAutoTags(
  manualTags: string[],
  title: string,
  excerpt: string,
  bodyMarkdown: string,
): string[] {
  const manualKeys = new Set(manualTags.map((tag) => tag.toLocaleLowerCase('th-TH')));
  const seen = new Set<string>();
  const result: string[] = [];

  for (const candidate of extractAutoTagCandidates(title, excerpt, bodyMarkdown)) {
    const tag = normalizeBlogTag(candidate);
    if (!tag || tag.length > MAX_BLOG_TAG_LENGTH) {
      continue;
    }
    const key = tag.toLocaleLowerCase('th-TH');
    if (manualKeys.has(key) || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(tag);
    if (result.length >= MAX_BLOG_AUTO_TAGS) {
      break;
    }
  }

  return result;
}

export function mergeBlogKeywords(manualTags: string[], autoTags: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];

  for (const tag of [...manualTags, ...autoTags]) {
    const normalized = normalizeBlogTag(tag);
    if (!normalized) {
      continue;
    }
    const key = normalized.toLocaleLowerCase('th-TH');
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(normalized);
  }

  return merged;
}

export function normalizeBlogFaqs(faqs: BlogFaqRecord[] | undefined): BlogFaqRecord[] {
  if (!faqs?.length) {
    return [];
  }

  const normalized: BlogFaqRecord[] = [];
  for (const item of faqs) {
    const question = item.question?.trim() ?? '';
    const answer = item.answer?.trim() ?? '';
    if (!question || !answer) {
      continue;
    }
    normalized.push({ question, answer });
    if (normalized.length >= MAX_BLOG_FAQ_ITEMS) {
      break;
    }
  }

  return normalized;
}

export function assertBlogFaqsValid(faqs: BlogFaqRecord[] | undefined): void {
  if (!faqs?.length) {
    return;
  }

  if (faqs.length > MAX_BLOG_FAQ_ITEMS) {
    throw new Error('BLOG_FAQ_TOO_MANY');
  }

  for (const item of faqs) {
    const question = item.question?.trim() ?? '';
    const answer = item.answer?.trim() ?? '';
    if (!question) {
      throw new Error('BLOG_FAQ_QUESTION_REQUIRED');
    }
    if (!answer) {
      throw new Error('BLOG_FAQ_ANSWER_REQUIRED');
    }
    if (question.length > MAX_BLOG_FAQ_QUESTION_LENGTH) {
      throw new Error('BLOG_FAQ_QUESTION_TOO_LONG');
    }
    if (answer.length > MAX_BLOG_FAQ_ANSWER_LENGTH) {
      throw new Error('BLOG_FAQ_ANSWER_TOO_LONG');
    }
  }
}

export function normalizeBlogRelatedLinks(
  links: BlogRelatedLinkRecord[] | undefined,
): BlogRelatedLinkRecord[] {
  if (!links?.length) {
    return [];
  }

  const seen = new Set<string>();
  const normalized: BlogRelatedLinkRecord[] = [];

  for (const link of links) {
    const targetId = link.targetId?.trim();
    if (!targetId || (link.type !== 'blog' && link.type !== 'product')) {
      continue;
    }
    const key = `${link.type}:${targetId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push({ type: link.type, targetId });
    if (normalized.length >= MAX_BLOG_RELATED_LINKS) {
      break;
    }
  }

  return normalized;
}

export function normalizeOptionalSeoText(
  value: string | null | undefined,
  maxLength: number,
): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}
