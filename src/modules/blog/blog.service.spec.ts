import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BlogPost, BlogPostStatus } from '../../database/entities/blog-post.entity';
import { StorageService } from '../storage/storage.service';
import { BlogService, MAX_BLOG_BODY_IMAGES } from './blog.service';

describe('BlogService', () => {
  let service: BlogService;
  const mockRepository = {
    findAndCount: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((data) => data),
    save: jest.fn(async (data) => ({
      ...data,
      id: 'post-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
    softRemove: jest.fn(),
  };
  const mockStorageService = {
    assertFolderImageUrl: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        BlogService,
        { provide: getRepositoryToken(BlogPost), useValue: mockRepository },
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

      expect(mockRepository.save).not.toHaveBeenCalled();
    });

    it('sets publishedAt when creating as published', async () => {
      mockRepository.findOne.mockResolvedValue(null);

      const saved = await service.create({
        title: 'Title',
        excerpt: 'Excerpt',
        bodyMarkdown: 'Body',
        status: BlogPostStatus.PUBLISHED,
      });

      expect(saved.status).toBe(BlogPostStatus.PUBLISHED);
      expect(saved.publishedAt).toBeInstanceOf(Date);
    });
  });
});
