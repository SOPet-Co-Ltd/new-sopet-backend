import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BlogPost, BlogPostStatus } from '../../database/entities/blog-post.entity';
import { Product, ProductStatus } from '../../database/entities/product.entity';
import { StoreStatus } from '../../database/entities/store.entity';
import { StorageService } from '../storage/storage.service';
import { BlogService, MAX_BLOG_BODY_IMAGES } from './blog.service';
import { BlogRelatedLinkKind } from './blog.types';
import { MAX_BLOG_MANUAL_TAGS, MAX_BLOG_TAG_LENGTH } from './blog-seo.util';

describe('BlogService', () => {
  let service: BlogService;
  const mockBlogRepository = {
    findAndCount: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((data) => data),
    save: jest.fn(async (data) => ({
      ...data,
      id: data.id ?? 'post-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
    softRemove: jest.fn(),
  };
  const mockProductRepository = {
    find: jest.fn(),
  };
  const mockStorageService = {
    assertFolderImageUrl: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getRepositoryToken(BlogPost), useValue: mockBlogRepository },
        { provide: getRepositoryToken(Product), useValue: mockProductRepository },
        { provide: StorageService, useValue: mockStorageService },
      ],
    }).compile();

    service = moduleRef.get(BlogService);
  });

  describe('extractMarkdownImageUrls', () => {
    it('collects markdown image URLs', () => {
      const urls = service.extractMarkdownImageUrls(
        'Intro\n![alt](https://cdn.example/blog/a.webp) tail',
      );
      expect(urls).toEqual(['https://cdn.example/blog/a.webp']);
    });
  });

  describe('create', () => {
    it('rejects too many body images', async () => {
      const manyImages = Array.from(
        { length: MAX_BLOG_BODY_IMAGES + 1 },
        (_, i) => `![x](https://cdn.example/blog/${i}.webp)`,
      ).join('\n');

      await expect(
        service.create({
          title: 'Title',
          excerpt: 'Excerpt',
          bodyMarkdown: manyImages,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(mockBlogRepository.save).not.toHaveBeenCalled();
    });

    it('sets publishedAt when creating as published', async () => {
      mockBlogRepository.findOne.mockResolvedValue(null);

      const saved = await service.create({
        title: 'Title',
        excerpt: 'Excerpt',
        bodyMarkdown: 'Body',
        status: BlogPostStatus.PUBLISHED,
      });

      expect(saved.status).toBe(BlogPostStatus.PUBLISHED);
      expect(saved.publishedAt).toBeInstanceOf(Date);
    });

    it('persists manual tags and generates auto tags from headings', async () => {
      mockBlogRepository.findOne.mockResolvedValue(null);

      const saved = await service.create({
        title: 'Dog food tips',
        excerpt: 'Short excerpt',
        bodyMarkdown: '## Healthy diet\n\n### Protein',
        tags: ['สุนัข'],
      });

      expect(saved.tags).toEqual(['สุนัข']);
      expect(saved.autoTags).toEqual(
        expect.arrayContaining(['Healthy diet', 'Protein', 'Dog food tips']),
      );
      expect(saved.authorName).toBe('Sopet');
    });

    it('rejects too many manual tags', async () => {
      mockBlogRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create({
          title: 'Title',
          excerpt: 'Excerpt',
          bodyMarkdown: 'Body',
          tags: Array.from({ length: MAX_BLOG_MANUAL_TAGS + 1 }, (_, i) => `tag-${i}`),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects manual tags over max length', async () => {
      mockBlogRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create({
          title: 'Title',
          excerpt: 'Excerpt',
          bodyMarkdown: 'Body',
          tags: ['a'.repeat(MAX_BLOG_TAG_LENGTH + 1)],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects FAQ rows with empty questions', async () => {
      mockBlogRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create({
          title: 'Title',
          excerpt: 'Excerpt',
          bodyMarkdown: 'Body',
          faqs: [{ question: '  ', answer: 'Answer' }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('resolveRelatedLinks', () => {
    it('omits unpublished blog and product targets for public resolution', async () => {
      const post = {
        id: 'post-main',
        relatedLinks: [
          { type: 'blog' as const, targetId: 'blog-draft' },
          { type: 'blog' as const, targetId: 'blog-pub' },
          { type: 'product' as const, targetId: 'prod-draft' },
          { type: 'product' as const, targetId: 'prod-pub' },
        ],
      } as BlogPost;

      mockBlogRepository.find.mockResolvedValue([
        {
          id: 'blog-draft',
          title: 'Draft post',
          slug: 'draft-post',
          status: BlogPostStatus.DRAFT,
        },
        {
          id: 'blog-pub',
          title: 'Published post',
          slug: 'published-post',
          status: BlogPostStatus.PUBLISHED,
        },
      ]);

      mockProductRepository.find.mockResolvedValue([
        {
          id: 'prod-draft',
          name: 'Draft product',
          slug: 'draft-product',
          status: ProductStatus.DRAFT,
          store: { slug: 'store-a', status: StoreStatus.APPROVED },
        },
        {
          id: 'prod-pub',
          name: 'Live product',
          slug: 'live-product',
          status: ProductStatus.PUBLISHED,
          store: { slug: 'store-a', status: StoreStatus.APPROVED },
        },
      ]);

      const links = await service.resolveRelatedLinks(post, { forPublic: true });

      expect(links).toEqual([
        {
          type: BlogRelatedLinkKind.BLOG,
          title: 'Published post',
          href: '/blog/published-post',
        },
        {
          type: BlogRelatedLinkKind.PRODUCT,
          title: 'Live product',
          href: '/product/live-product-store-a',
        },
      ]);
    });
  });

  describe('findAllAdminPaginated', () => {
    it('returns a page with pagination metadata', async () => {
      const row = { id: 'post-1', title: 'A', updatedAt: new Date() };
      mockBlogRepository.findAndCount.mockResolvedValue([[row], 25]);

      const result = await service.findAllAdminPaginated(2, 10);

      expect(mockBlogRepository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 10,
          take: 10,
          where: { deletedAt: expect.anything() },
        }),
      );
      expect(result.items).toEqual([row]);
      expect(result.pagination).toMatchObject({
        page: 2,
        limit: 10,
        total: 25,
        totalPages: 3,
      });
    });
  });

  describe('customJsonLd', () => {
    it('persists normalized valid customJsonLd on create and update', async () => {
      mockBlogRepository.findOne.mockResolvedValue(null);

      const created = await service.create({
        title: 'Title',
        excerpt: 'Excerpt',
        bodyMarkdown: 'Body',
        customJsonLd: JSON.stringify({ '@type': 'VideoObject', name: 'Demo video' }),
      });

      expect(JSON.parse(created.customJsonLd!)).toEqual({
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        name: 'Demo video',
      });

      mockBlogRepository.findOne.mockResolvedValue(created);
      const updated = await service.update(created.id, {
        customJsonLd: JSON.stringify({ '@type': 'MedicalWebPage', name: 'Vet guide' }),
      });

      expect(JSON.parse(updated.customJsonLd!)).toEqual({
        '@context': 'https://schema.org',
        '@type': 'MedicalWebPage',
        name: 'Vet guide',
      });
    });

    it('clears customJsonLd when updated with empty string or null', async () => {
      mockBlogRepository.findOne.mockResolvedValue({
        id: 'post-1',
        title: 'Title',
        slug: 'title',
        excerpt: 'Excerpt',
        bodyMarkdown: 'Body',
        status: BlogPostStatus.DRAFT,
        tags: [],
        customJsonLd: '{"@type":"VideoObject"}',
      });

      const clearedEmpty = await service.update('post-1', { customJsonLd: '   ' });
      expect(clearedEmpty.customJsonLd).toBeNull();

      const clearedNull = await service.update('post-1', { customJsonLd: null });
      expect(clearedNull.customJsonLd).toBeNull();
    });

    it('rejects invalid customJsonLd on create and update without saving', async () => {
      mockBlogRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create({
          title: 'Title',
          excerpt: 'Excerpt',
          bodyMarkdown: 'Body',
          customJsonLd: '{"@type":"BlogPosting"}',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      mockBlogRepository.findOne.mockResolvedValue({
        id: 'post-1',
        title: 'Title',
        slug: 'title',
        excerpt: 'Excerpt',
        bodyMarkdown: 'Body',
        status: BlogPostStatus.DRAFT,
        tags: [],
        customJsonLd: null,
      });

      await expect(
        service.update('post-1', {
          customJsonLd: '{"@type":"VideoObject","aggregateRating":{"ratingValue":5}}',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(mockBlogRepository.save).not.toHaveBeenCalled();
    });
  });
});
