import 'reflect-metadata';
import { BlogPostStatus } from '../../database/entities/blog-post.entity';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import { BlogResolver } from './blog.resolver';
import type { BlogService } from './blog.service';
import type { AuditLogsService } from '../audit-logs/audit-logs.service';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_EMAIL = 'admin@sopet.org';
const POST_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const graphqlContext: GraphqlContext = {
  req: { requestId: 'req-blog-1', headers: { 'x-forwarded-for': '203.0.113.10' } },
  res: {},
  loaders: { productSoldCount: { load: jest.fn() } as never },
};

function postEntity(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date();
  return {
    id: POST_ID,
    title: 'Blog',
    slug: 'blog',
    excerpt: 'Excerpt',
    bodyMarkdown: 'Body',
    coverImageUrl: null,
    status: BlogPostStatus.DRAFT,
    publishedAt: null,
    tags: [],
    autoTags: [],
    authorName: 'Sopet',
    relatedLinks: [],
    seoTitle: null,
    seoDescription: null,
    faqs: [],
    customJsonLd: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

describe('BlogResolver', () => {
  let blogService: jest.Mocked<
    Pick<
      BlogService,
      | 'findPublished'
      | 'findPublishedBySlug'
      | 'findAllAdmin'
      | 'findByIdAdmin'
      | 'create'
      | 'update'
      | 'softDelete'
      | 'resolveRelatedLinks'
    >
  >;
  let auditLogsService: jest.Mocked<Pick<AuditLogsService, 'log'>>;
  let resolver: BlogResolver;

  beforeEach(() => {
    blogService = {
      findPublished: jest.fn(),
      findPublishedBySlug: jest.fn(),
      findAllAdmin: jest.fn(),
      findByIdAdmin: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      softDelete: jest.fn(),
      resolveRelatedLinks: jest.fn().mockResolvedValue([]),
    };
    auditLogsService = { log: jest.fn().mockResolvedValue(undefined) };
    resolver = new BlogResolver(
      blogService as unknown as BlogService,
      auditLogsService as unknown as AuditLogsService,
    );
  });

  it('createBlogPost writes audit log', async () => {
    blogService.create.mockResolvedValue(postEntity());

    await resolver.createBlogPost(
      ADMIN_ID,
      ADMIN_EMAIL,
      {
        title: 'Blog',
        excerpt: 'Excerpt',
        bodyMarkdown: 'Body',
      },
      graphqlContext,
    );

    expect(auditLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: AuditActorType.ADMIN,
        actorId: ADMIN_ID,
        action: AuditAction.BLOG_POST_CREATED,
        resourceType: AuditResourceType.BLOG,
        resourceId: POST_ID,
      }),
    );
  });

  it('deleteBlogPost writes deleted audit log', async () => {
    blogService.softDelete.mockResolvedValue(true);

    await resolver.deleteBlogPost(ADMIN_ID, ADMIN_EMAIL, POST_ID, graphqlContext);

    expect(auditLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.BLOG_POST_DELETED,
        resourceId: POST_ID,
      }),
    );
  });
});
