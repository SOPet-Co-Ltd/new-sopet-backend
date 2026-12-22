import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { decodeSlugParam, generateSlug } from '../../common/utils/slug.util';
import { BlogPost, BlogPostStatus } from '../../database/entities/blog-post.entity';
import { PaginationMeta } from '../../graphql/models/types';
import { StorageService } from '../storage/storage.service';
import type { CreateBlogPostInput, UpdateBlogPostInput } from './blog.inputs';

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

    const post = this.blogPostRepository.create({
      title: input.title.trim(),
      slug,
      excerpt: input.excerpt.trim(),
      bodyMarkdown: input.bodyMarkdown,
      coverImageUrl: this.normalizeOptionalUrl(input.coverImageUrl),
      status,
      publishedAt,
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

    return this.blogPostRepository.save(post);
  }

  async softDelete(id: string): Promise<boolean> {
    const post = await this.requireAdminPost(id);
    await this.blogPostRepository.softRemove(post);
    return true;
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
