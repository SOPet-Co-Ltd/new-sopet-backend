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
export const MAX_BLOG_CUSTOM_JSON_LD_LENGTH = 50_000;
export const MAX_BLOG_CUSTOM_JSON_LD_DEPTH = 12;
export const MAX_BLOG_CUSTOM_JSON_LD_BLOCKS = 5;
export const ALLOWED_BLOG_CUSTOM_JSON_LD_CONTEXTS = [
  'https://schema.org',
  'https://schema.org/',
  'http://schema.org',
  'http://schema.org/',
] as const;
export const ALLOWED_BLOG_CUSTOM_JSON_LD_TYPES = [
  'VideoObject',
  'ItemList',
  'MedicalWebPage',
] as const;
export const BLOCKED_BLOG_CUSTOM_JSON_LD_TYPES = [
  'BlogPosting',
  'FAQPage',
  'BreadcrumbList',
] as const;
export const BLOCKED_BLOG_CUSTOM_JSON_LD_KEYS = ['review', 'aggregateRating'] as const;
export const FORBIDDEN_JSON_KEYS = ['__proto__', 'constructor', 'prototype'] as const;

const ALLOWED_CONTEXTS = new Set<string>(ALLOWED_BLOG_CUSTOM_JSON_LD_CONTEXTS);
const ALLOWED_TYPES_BY_LOWER = new Map<string, string>(
  ALLOWED_BLOG_CUSTOM_JSON_LD_TYPES.map((type) => [type.toLowerCase(), type]),
);
const BLOCKED_TYPES_BY_LOWER = new Map<string, string>(
  BLOCKED_BLOG_CUSTOM_JSON_LD_TYPES.map((type) => [type.toLowerCase(), type]),
);
const BLOCKED_KEYS_LOWER = new Set<string>(
  BLOCKED_BLOG_CUSTOM_JSON_LD_KEYS.map((key) => key.toLowerCase()),
);
const FORBIDDEN_JSON_KEYS_LOWER = new Set<string>(
  FORBIDDEN_JSON_KEYS.map((key) => key.toLowerCase()),
);
const FORBIDDEN_NESTED_TYPES_LOWER = new Set<string>(['review', 'aggregaterating']);
const SCHEMA_ORG_PREFIX_PATTERN = /^(?:https?:\/\/(?:www\.)?schema\.org[/#]|schema:)/i;
const PLACEHOLDER_VIDEO_ID_PATTERN = /\bVIDEO_ID\b/;
const PLACEHOLDER_ITEM_PATH_PATTERN = /path-to-item-\d*/i;
const PLACEHOLDER_THUMBNAIL_PATTERN = /https?:\/\/(?:www\.)?sopet\.org\/images\/thumbnail\.jpg\b/i;
const PLACEHOLDER_EXACT_VALUES = new Set(['หัวข้อบทความ', 'คำอธิบายสั้น']);
const PLACEHOLDER_SUBSTRINGS = ['ระบุโรคหรืออาการ', 'ระบุชื่อสัตวแพทย์ผู้ตรวจ'] as const;
const UNSAFE_SCRIPT_PATTERN = /<\/?script|<!--/i;
const UNSAFE_URL_SCHEME_PATTERN = /^\s*(?:javascript|vbscript|data):/i;

function normalizeSchemaTerm(raw: string): string {
  return raw.trim().replace(SCHEMA_ORG_PREFIX_PATTERN, '').toLowerCase();
}

function findCustomJsonLdPlaceholder(value: string): string | null {
  const trimmed = value.trim();
  if (PLACEHOLDER_EXACT_VALUES.has(trimmed)) {
    return trimmed;
  }
  for (const token of PLACEHOLDER_SUBSTRINGS) {
    if (trimmed.includes(token)) {
      return token;
    }
  }
  if (PLACEHOLDER_VIDEO_ID_PATTERN.test(trimmed)) {
    return 'VIDEO_ID';
  }
  const itemPathMatch = PLACEHOLDER_ITEM_PATH_PATTERN.exec(trimmed);
  if (itemPathMatch) {
    return itemPathMatch[0];
  }
  if (PLACEHOLDER_THUMBNAIL_PATTERN.test(trimmed)) {
    return 'sopet.org/images/thumbnail.jpg';
  }
  return null;
}

export class BlogCustomJsonLdValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'BlogCustomJsonLdValidationError';
  }
}

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatChildPath(parentPath: string, key: string): string {
  return parentPath === 'root' ? key : `${parentPath}.${key}`;
}

function formatIndexPath(parentPath: string, index: number): string {
  return parentPath === 'root' ? `[${index}]` : `${parentPath}[${index}]`;
}

function extractTopLevelSchemaTypes(node: Record<string, unknown>, path: string): string[] {
  const rawType = node['@type'];
  if (typeof rawType === 'string') {
    const trimmed = rawType.trim();
    if (!trimmed) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_MISSING_TYPE',
        'JSON-LD must specify "@type"',
        { path },
      );
    }
    return [trimmed];
  }

  if (Array.isArray(rawType) && rawType.length > 0) {
    const types: string[] = [];
    for (const item of rawType) {
      if (typeof item !== 'string' || !item.trim()) {
        throw new BlogCustomJsonLdValidationError(
          'BLOG_CUSTOM_JSON_LD_MISSING_TYPE',
          'JSON-LD "@type" array must contain only non-empty strings',
          { path },
        );
      }
      types.push(item.trim());
    }
    return types;
  }

  throw new BlogCustomJsonLdValidationError(
    'BLOG_CUSTOM_JSON_LD_MISSING_TYPE',
    'JSON-LD must specify "@type"',
    { path },
  );
}

function assertNoForbiddenFields(value: unknown, path: string, depth = 0): void {
  if (depth > MAX_BLOG_CUSTOM_JSON_LD_DEPTH) {
    throw new BlogCustomJsonLdValidationError(
      'BLOG_CUSTOM_JSON_LD_TOO_DEEP',
      `JSON-LD nesting exceeds maximum depth of ${MAX_BLOG_CUSTOM_JSON_LD_DEPTH}`,
      { maxDepth: MAX_BLOG_CUSTOM_JSON_LD_DEPTH, path },
    );
  }

  if (typeof value === 'string') {
    if (UNSAFE_SCRIPT_PATTERN.test(value)) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_UNSAFE_VALUE',
        `Unsafe script or HTML comment detected at ${path}`,
        { reason: 'script_tag', path },
      );
    }
    if (UNSAFE_URL_SCHEME_PATTERN.test(value)) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_UNSAFE_VALUE',
        `Unsafe URL scheme detected at ${path}`,
        { reason: 'unsafe_url_scheme', path },
      );
    }
    const placeholder = findCustomJsonLdPlaceholder(value);
    if (placeholder) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_PLACEHOLDER_VALUE',
        `Template placeholder "${placeholder}" must be replaced before saving at ${path}`,
        { placeholder, path },
      );
    }
    return;
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      assertNoForbiddenFields(value[index], formatIndexPath(path, index), depth + 1);
    }
    return;
  }

  if (!isPlainJsonObject(value)) {
    return;
  }

  if (depth > 0) {
    const rawContext = value['@context'];
    const hasContext =
      rawContext !== undefined &&
      rawContext !== null &&
      !(typeof rawContext === 'string' && !rawContext.trim());
    if (
      hasContext &&
      (typeof rawContext !== 'string' || !ALLOWED_CONTEXTS.has(rawContext.trim()))
    ) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_INVALID_CONTEXT',
        '@context must be https://schema.org',
        { path: formatChildPath(path, '@context') },
      );
    }
  }

  const rawType = value['@type'];
  const nestedTypes =
    typeof rawType === 'string'
      ? [rawType]
      : Array.isArray(rawType)
        ? rawType.filter((item): item is string => typeof item === 'string')
        : [];
  for (const item of nestedTypes) {
    const trimmed = item.trim();
    const normalized = normalizeSchemaTerm(trimmed);
    if (FORBIDDEN_NESTED_TYPES_LOWER.has(normalized)) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_FORBIDDEN_FIELD',
        `Forbidden schema type "${trimmed}" at ${formatChildPath(path, '@type')}`,
        { field: trimmed, path: formatChildPath(path, '@type') },
      );
    }
    if (depth > 0 && BLOCKED_TYPES_BY_LOWER.has(normalized)) {
      const blockedSystemType = BLOCKED_TYPES_BY_LOWER.get(normalized)!;
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_DISALLOWED_SYSTEM_TYPE',
        `Schema type "${blockedSystemType}" is already generated by the system`,
        { type: trimmed, path: formatChildPath(path, '@type') },
      );
    }
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    const fieldPath = formatChildPath(path, key);
    if (FORBIDDEN_JSON_KEYS_LOWER.has(key.toLowerCase())) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_UNSAFE_VALUE',
        `Forbidden key "${key}" at ${fieldPath}`,
        { reason: 'forbidden_key', field: key, path: fieldPath },
      );
    }
    if (BLOCKED_KEYS_LOWER.has(normalizeSchemaTerm(key))) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_FORBIDDEN_FIELD',
        `Forbidden field "${key}" at ${fieldPath}`,
        { field: key, path: fieldPath },
      );
    }
    assertNoForbiddenFields(nestedValue, fieldPath, depth + 1);
  }
}

function validateAndNormalizeTopLevelObject(
  node: Record<string, unknown>,
  path: string,
): Record<string, unknown> {
  const types = extractTopLevelSchemaTypes(node, path);

  for (const type of types) {
    const normalized = normalizeSchemaTerm(type);
    const blockedSystemType = BLOCKED_TYPES_BY_LOWER.get(normalized);
    if (blockedSystemType) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_DISALLOWED_SYSTEM_TYPE',
        `Schema type "${blockedSystemType}" is already generated by the system`,
        { type, path },
      );
    }

    if (!ALLOWED_TYPES_BY_LOWER.has(normalized)) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_UNSUPPORTED_TYPE',
        `Schema type "${type}" is not allowed`,
        { type, allowedTypes: [...ALLOWED_BLOG_CUSTOM_JSON_LD_TYPES], path },
      );
    }
  }

  const rawContext = node['@context'];
  const hasContext =
    rawContext !== undefined &&
    rawContext !== null &&
    !(typeof rawContext === 'string' && !rawContext.trim());

  if (hasContext) {
    if (typeof rawContext !== 'string' || !ALLOWED_CONTEXTS.has(rawContext.trim())) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_INVALID_CONTEXT',
        '@context must be https://schema.org',
        { path },
      );
    }
    return node;
  }

  return {
    '@context': 'https://schema.org',
    ...node,
  };
}

export function parseAndValidateCustomJsonLd(raw: string | null | undefined): string | null {
  if (raw == null) {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.length > MAX_BLOG_CUSTOM_JSON_LD_LENGTH) {
    throw new BlogCustomJsonLdValidationError(
      'BLOG_CUSTOM_JSON_LD_TOO_LARGE',
      `Custom JSON-LD exceeds ${MAX_BLOG_CUSTOM_JSON_LD_LENGTH} characters`,
      { maxLength: MAX_BLOG_CUSTOM_JSON_LD_LENGTH },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid JSON syntax';
    throw new BlogCustomJsonLdValidationError('BLOG_CUSTOM_JSON_LD_PARSE_ERROR', reason, {
      reason,
    });
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_INVALID_ROOT',
        'Custom JSON-LD array must not be empty',
        { path: 'root' },
      );
    }
    if (parsed.length > MAX_BLOG_CUSTOM_JSON_LD_BLOCKS) {
      throw new BlogCustomJsonLdValidationError(
        'BLOG_CUSTOM_JSON_LD_TOO_MANY_BLOCKS',
        `Custom JSON-LD allows at most ${MAX_BLOG_CUSTOM_JSON_LD_BLOCKS} blocks`,
        { maxBlocks: MAX_BLOG_CUSTOM_JSON_LD_BLOCKS },
      );
    }

    const normalizedItems = parsed.map((item, index) => {
      const path = `[${index}]`;
      if (!isPlainJsonObject(item)) {
        throw new BlogCustomJsonLdValidationError(
          'BLOG_CUSTOM_JSON_LD_INVALID_ROOT',
          `Custom JSON-LD item at ${path} must be a JSON object`,
          { path },
        );
      }
      assertNoForbiddenFields(item, path);
      return validateAndNormalizeTopLevelObject(item, path);
    });

    return JSON.stringify(normalizedItems, null, 2);
  }

  if (!isPlainJsonObject(parsed)) {
    throw new BlogCustomJsonLdValidationError(
      'BLOG_CUSTOM_JSON_LD_INVALID_ROOT',
      'Custom JSON-LD must be a JSON object or array of objects',
      { path: 'root' },
    );
  }

  assertNoForbiddenFields(parsed, 'root');
  const normalized = validateAndNormalizeTopLevelObject(parsed, 'root');
  return JSON.stringify(normalized, null, 2);
}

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
