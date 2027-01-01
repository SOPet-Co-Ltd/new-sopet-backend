import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { decodeSlugParam, generateSlug } from '../../common/utils/slug.util';
import { BlogPost, BlogPostStatus } from '../../database/entities/blog-post.entity';
import { Product, ProductStatus } from '../../database/entities/product.entity';
import { StoreStatus } from '../../database/entities/store.entity';
import { PaginationMeta } from '../../graphql/models/types';
import { StorageService } from '../storage/storage.service';
import type { CreateBlogPostInput, UpdateBlogPostInput } from './blog.inputs';
import {
  BLOG_DEFAULT_AUTHOR_NAME,
  BlogCustomJsonLdValidationError,
  assertBlogFaqsValid,
  assertManualTagsValid,
  generateAutoTags,
  normalizeBlogFaqs,
  normalizeBlogRelatedLinks,
  normalizeManualTags,
  normalizeOptionalSeoText,
  parseAndValidateCustomJsonLd,
  type BlogRelatedLinkRecord,
} from './blog-seo.util';
import { BlogRelatedLinkKind, type BlogResolvedRelatedLinkType } from './blog.types';

export const MAX_BLOG_BODY_IMAGES = 20;

const MARKDOWN_IMAGE_URL_PATTERN = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

type PaginatedBlogPosts = {
  items: BlogPost[];
  pagination: PaginationMeta;
};

@Injectable()
export class BlogService {
  constructor(
    @InjectRepository(BlogPost)
    private readonly blogPostRepository: Repository<BlogPost>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly storageService: StorageService,
  ) {}

  async findPublished(page = 1, limit = 12): Promise<PaginatedBlogPosts> {
    const skip = (page - 1) * limit;

    const [items, total] = await this.blogPostRepository.findAndCount({
      where: { status: BlogPostStatus.PUBLISHED, deletedAt: IsNull() },
      order: { publishedAt: 'DESC', createdAt: 'DESC', id: 'DESC' },
      skip,
      take: limit,
    });

    return {
      items,
      pagination: this.buildPagination(page, limit, total),
    };
  }

  async findAllPublishedForSitemap(): Promise<Pick<BlogPost, 'slug' | 'updatedAt'>[]> {
    return this.blogPostRepository.find({
      select: ['slug', 'updatedAt'],
      where: { status: BlogPostStatus.PUBLISHED, deletedAt: IsNull() },
      order: { publishedAt: 'DESC', id: 'DESC' },
    });
  }

  async findPublishedBySlug(slugParam: string): Promise<BlogPost | null> {
    const slug = decodeSlugParam(slugParam);
    return this.blogPostRepository.findOne({
      where: {
        slug,
        status: BlogPostStatus.PUBLISHED,
        deletedAt: IsNull(),
      },
    });
  }

  async findAllAdmin(): Promise<BlogPost[]> {
    return this.blogPostRepository.find({
      where: { deletedAt: IsNull() },
      order: { updatedAt: 'DESC', id: 'DESC' },
    });
  }

  async findAllAdminPaginated(page = 1, limit = 20): Promise<PaginatedBlogPosts> {
    const skip = (page - 1) * limit;

    const [items, total] = await this.blogPostRepository.findAndCount({
      where: { deletedAt: IsNull() },
      order: { updatedAt: 'DESC', id: 'DESC' },
      skip,
      take: limit,
    });

    return {
      items,
      pagination: this.buildPagination(page, limit, total),
    };
  }

  async findByIdAdmin(id: string): Promise<BlogPost | null> {
    return this.blogPostRepository.findOne({
      where: { id, deletedAt: IsNull() },
    });
  }

  async create(input: CreateBlogPostInput): Promise<BlogPost> {
    const slug = await this.resolveUniqueSlug(
      input.slug?.trim() || generateSlug(input.title, 'blog-post'),
      null,
    );
    this.validateCoverImageUrl(input.coverImageUrl ?? null);
    this.validateBodyMarkdown(input.bodyMarkdown);

    const status = input.status ?? BlogPostStatus.DRAFT;
    const publishedAt = status === BlogPostStatus.PUBLISHED ? new Date() : null;

    const title = input.title.trim();
    const excerpt = input.excerpt.trim();
    const bodyMarkdown = input.bodyMarkdown;
    this.assertManualTags(input.tags);
    const tags = normalizeManualTags(input.tags);
    const autoTags = generateAutoTags(tags, title, excerpt, bodyMarkdown);
    const faqs = this.prepareFaqs(input.faqs);
    const customJsonLd = this.prepareCustomJsonLd(input.customJsonLd);

    const post = this.blogPostRepository.create({
      title,
      slug,
      excerpt,
      bodyMarkdown,
      coverImageUrl: this.normalizeOptionalUrl(input.coverImageUrl),
      status,
      publishedAt,
      tags,
      autoTags,
      authorName: BLOG_DEFAULT_AUTHOR_NAME,
      relatedLinks: normalizeBlogRelatedLinks(input.relatedLinkRefs),
      seoTitle: normalizeOptionalSeoText(input.seoTitle, 70),
      seoDescription: normalizeOptionalSeoText(input.seoDescription, 160),
      faqs,
      customJsonLd,
    });

    return this.blogPostRepository.save(post);
  }

  async update(id: string, input: UpdateBlogPostInput): Promise<BlogPost> {
    const post = await this.requireAdminPost(id);
    const previousStatus = post.status;

    if (input.title !== undefined) {
      post.title = input.title.trim();
    }
    if (input.excerpt !== undefined) {
      post.excerpt = input.excerpt.trim();
    }
    if (input.bodyMarkdown !== undefined) {
      this.validateBodyMarkdown(input.bodyMarkdown);
      post.bodyMarkdown = input.bodyMarkdown;
    }
    if (input.coverImageUrl !== undefined) {
      const cover = this.normalizeOptionalUrl(input.coverImageUrl);
      this.validateCoverImageUrl(cover);
      post.coverImageUrl = cover;
    }
    if (input.slug !== undefined) {
      post.slug = await this.resolveUniqueSlug(input.slug.trim(), post.id);
    }
    if (input.status !== undefined) {
      post.status = input.status;
      if (
        input.status === BlogPostStatus.PUBLISHED &&
        previousStatus !== BlogPostStatus.PUBLISHED &&
        !post.publishedAt
      ) {
        post.publishedAt = new Date();
      }
    }
    if (input.tags !== undefined) {
      this.assertManualTags(input.tags);
      post.tags = normalizeManualTags(input.tags);
    }
    if (input.seoTitle !== undefined) {
      post.seoTitle = normalizeOptionalSeoText(input.seoTitle, 70);
    }
    if (input.seoDescription !== undefined) {
      post.seoDescription = normalizeOptionalSeoText(input.seoDescription, 160);
    }
    if (input.faqs !== undefined) {
      post.faqs = this.prepareFaqs(input.faqs);
    }
    if (input.relatedLinkRefs !== undefined) {
      post.relatedLinks = normalizeBlogRelatedLinks(input.relatedLinkRefs);
    }
    if (input.customJsonLd !== undefined) {
      post.customJsonLd = this.prepareCustomJsonLd(input.customJsonLd);
    }

    post.authorName = BLOG_DEFAULT_AUTHOR_NAME;
    post.autoTags = generateAutoTags(post.tags ?? [], post.title, post.excerpt, post.bodyMarkdown);

    return this.blogPostRepository.save(post);
  }

  async resolveRelatedLinks(
    post: BlogPost,
    options?: { forPublic?: boolean },
  ): Promise<BlogResolvedRelatedLinkType[]> {
    const refs = normalizeBlogRelatedLinks(post.relatedLinks);
    if (refs.length === 0) {
      return [];
    }

    const blogIds = refs.filter((ref) => ref.type === 'blog').map((ref) => ref.targetId);
    const productIds = refs.filter((ref) => ref.type === 'product').map((ref) => ref.targetId);

    const [blogPosts, products] = await Promise.all([
      blogIds.length
        ? this.blogPostRepository.find({
            where: {
              id: In(blogIds),
              deletedAt: IsNull(),
              ...(options?.forPublic ? { status: BlogPostStatus.PUBLISHED } : {}),
            },
          })
        : Promise.resolve([]),
      productIds.length
        ? this.productRepository.find({
            where: {
              id: In(productIds),
              deletedAt: IsNull(),
              ...(options?.forPublic ? { status: ProductStatus.PUBLISHED } : {}),
            },
            relations: { store: true },
          })
        : Promise.resolve([]),
    ]);

    const blogById = new Map(blogPosts.map((item) => [item.id, item]));
    const productById = new Map(products.map((item) => [item.id, item]));

    const resolved: BlogResolvedRelatedLinkType[] = [];

    for (const ref of refs) {
      if (ref.type === 'blog') {
        if (ref.targetId === post.id) {
          continue;
        }
        const target = blogById.get(ref.targetId);
        if (!target) {
          continue;
        }
        if (options?.forPublic && target.status !== BlogPostStatus.PUBLISHED) {
          continue;
        }
        resolved.push({
          type: BlogRelatedLinkKind.BLOG,
          title: target.title,
          href: `/blog/${target.slug}`,
        });
        continue;
      }

      const product = productById.get(ref.targetId);
      if (!product?.store) {
        continue;
      }
      if (
        options?.forPublic &&
        (product.status !== ProductStatus.PUBLISHED ||
          product.store.status !== StoreStatus.APPROVED)
      ) {
        continue;
      }
      resolved.push({
        type: BlogRelatedLinkKind.PRODUCT,
        title: product.name,
        href: `/product/${product.slug}-${product.store.slug}`,
      });
    }

    return resolved;
  }

  async softDelete(id: string): Promise<boolean> {
    const post = await this.requireAdminPost(id);
    await this.blogPostRepository.softRemove(post);
    return true;
  }

  private assertManualTags(tags: string[] | undefined): void {
    try {
      assertManualTagsValid(tags);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'BLOG_TAGS_INVALID';
      throw new BadRequestException({ code, message: 'แท็กไม่ถูกต้อง' });
    }
  }

  private prepareFaqs(faqs: CreateBlogPostInput['faqs']) {
    try {
      assertBlogFaqsValid(faqs);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'BLOG_FAQ_INVALID';
      const message = this.faqErrorMessage(code);
      throw new BadRequestException({ code, message });
    }
    return normalizeBlogFaqs(faqs);
  }

  private prepareCustomJsonLd(raw: string | null | undefined): string | null {
    try {
      return parseAndValidateCustomJsonLd(raw);
    } catch (error) {
      if (error instanceof BlogCustomJsonLdValidationError) {
        throw new BadRequestException({
          code: error.code,
          message: error.message,
          details: error.details,
        });
      }
      throw new BadRequestException({
        code: 'BLOG_CUSTOM_JSON_LD_PARSE_ERROR',
        message: 'รูปแบบ JSON-LD ไม่ถูกต้อง',
      });
    }
  }

  private faqErrorMessage(code: string): string {
    switch (code) {
      case 'BLOG_FAQ_TOO_MANY':
        return `คำถามที่พบบ่อยได้สูงสุด ${8} รายการ`;
      case 'BLOG_FAQ_QUESTION_REQUIRED':
        return 'กรุณากรอกคำถามให้ครบทุกแถว';
      case 'BLOG_FAQ_ANSWER_REQUIRED':
        return 'กรุณากรอกคำตอบให้ครบทุกแถว';
      case 'BLOG_FAQ_QUESTION_TOO_LONG':
        return 'คำถามยาวเกินกำหนด';
      case 'BLOG_FAQ_ANSWER_TOO_LONG':
        return 'คำตอบยาวเกินกำหนด';
      default:
        return 'ข้อมูลคำถามที่พบบ่อยไม่ถูกต้อง';
    }
  }

  private async requireAdminPost(id: string): Promise<BlogPost> {
    const post = await this.findByIdAdmin(id);
    if (!post) {
      throw new NotFoundException({
        code: 'BLOG_POST_NOT_FOUND',
        message: 'Blog post not found',
      });
    }
    return post;
  }

  private buildPagination(page: number, limit: number, total: number): PaginationMeta {
    return {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  private normalizeOptionalUrl(url: string | null | undefined): string | null {
    const trimmed = url?.trim();
    return trimmed ? trimmed : null;
  }

  private validateCoverImageUrl(url: string | null): void {
    if (!url) {
      return;
    }
    this.storageService.assertFolderImageUrl(url, 'blog');
  }

  private validateBodyMarkdown(bodyMarkdown: string): void {
    const urls = this.extractMarkdownImageUrls(bodyMarkdown);
    if (urls.length > MAX_BLOG_BODY_IMAGES) {
      throw new BadRequestException({
        code: 'BLOG_BODY_TOO_MANY_IMAGES',
        message: `บทความสามารถมีรูปในเนื้อหาได้สูงสุด ${MAX_BLOG_BODY_IMAGES} รูป`,
      });
    }

    for (const url of urls) {
      this.storageService.assertFolderImageUrl(url, 'blog');
    }
  }

  extractMarkdownImageUrls(bodyMarkdown: string): string[] {
    const urls: string[] = [];
    const pattern = new RegExp(MARKDOWN_IMAGE_URL_PATTERN.source, 'g');
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(bodyMarkdown)) !== null) {
      const url = match[1]?.trim();
      if (url) {
        urls.push(url);
      }
    }
    return urls;
  }

  private async resolveUniqueSlug(provided: string, excludeId: string | null): Promise<string> {
    const slug = generateSlug(provided, '');
    if (!slug) {
      throw new BadRequestException({
        code: 'INVALID_BLOG_SLUG',
        message: 'รูปแบบ slug ไม่ถูกต้อง',
      });
    }

    let candidate = slug;
    let counter = 1;

    while (await this.slugTaken(candidate, excludeId)) {
      candidate = `${slug}-${counter}`;
      counter += 1;
      if (counter > 100) {
        throw new ConflictException({
          code: 'BLOG_SLUG_EXISTS',
          message: 'ชื่อย่อ (slug) นี้ถูกใช้งานแล้ว',
        });
      }
    }

    return candidate;
  }

  private async slugTaken(slug: string, excludeId: string | null): Promise<boolean> {
    const existing = await this.blogPostRepository.findOne({
      where: { slug, deletedAt: IsNull() },
    });
    if (!existing) {
      return false;
    }
    if (excludeId && existing.id === excludeId) {
      return false;
    }
    return true;
  }
}

export type { BlogRelatedLinkRecord };
