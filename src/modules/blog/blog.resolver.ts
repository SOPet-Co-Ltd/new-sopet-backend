import { UseGuards } from '@nestjs/common';
import { Args, Context, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Public, Roles, CurrentUser, RequireAdminPermission } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { BlogPost, BlogPostStatus } from '../../database/entities/blog-post.entity';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';
import { BlogService } from './blog.service';
import { BlogPostsQueryInput, CreateBlogPostInput, UpdateBlogPostInput } from './blog.inputs';
import {
  BlogPostConnection,
  BlogPostType,
  BlogRelatedLinkKind,
  type BlogResolvedRelatedLinkType,
} from './blog.types';

type MapBlogPostOptions = {
  relatedLinks?: BlogResolvedRelatedLinkType[];
};

async function mapBlogPostEntity(
  post: BlogPost,
  blogService: BlogService,
  options: MapBlogPostOptions = {},
): Promise<BlogPostType> {
  const relatedLinkRefs = (post.relatedLinks ?? []).map((link) => ({
    type: link.type === 'product' ? BlogRelatedLinkKind.PRODUCT : BlogRelatedLinkKind.BLOG,
    targetId: link.targetId,
  }));

  const relatedLinks =
    options.relatedLinks ?? (await blogService.resolveRelatedLinks(post, { forPublic: false }));

  return {
    id: post.id,
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    bodyMarkdown: post.bodyMarkdown,
    coverImageUrl: post.coverImageUrl,
    status: post.status,
    publishedAt: post.publishedAt,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    tags: post.tags ?? [],
    autoTags: post.autoTags ?? [],
    authorName: post.authorName ?? 'Sopet',
    seoTitle: post.seoTitle,
    seoDescription: post.seoDescription,
    faqs: post.faqs ?? [],
    customJsonLd: post.customJsonLd ?? null,
    relatedLinkRefs,
    relatedLinks,
  };
}

@Resolver()
export class BlogResolver {
  constructor(
    private readonly blogService: BlogService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  @Query(() => BlogPostConnection)
  @Public()
  async blogPosts(
    @Args('page', { type: () => Int, nullable: true, defaultValue: 1 }) page: number,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 12 }) limit: number,
  ): Promise<BlogPostConnection> {
    const result = await this.blogService.findPublished(page, limit);
    const items = await Promise.all(
      result.items.map((post) => mapBlogPostEntity(post, this.blogService)),
    );
    return {
      items,
      pagination: result.pagination,
    };
  }

  @Query(() => BlogPostType, { nullable: true })
  @Public()
  async blogPostBySlug(@Args('slug') slug: string): Promise<BlogPostType | null> {
    const post = await this.blogService.findPublishedBySlug(slug);
    if (!post) {
      return null;
    }
    const relatedLinks = await this.blogService.resolveRelatedLinks(post, {
      forPublic: true,
    });
    return mapBlogPostEntity(post, this.blogService, { relatedLinks });
  }

  @Query(() => [BlogPostType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.blog.read')
  async adminBlogPosts(): Promise<BlogPostType[]> {
    const posts = await this.blogService.findAllAdmin();
    return Promise.all(posts.map((post) => mapBlogPostEntity(post, this.blogService)));
  }

  @Query(() => BlogPostConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.blog.read')
  async adminBlogPostsConnection(
    @Args('input', { nullable: true }) input?: BlogPostsQueryInput,
  ): Promise<BlogPostConnection> {
    const page = input?.page ?? 1;
    const limit = input?.limit ?? 20;
    const result = await this.blogService.findAllAdminPaginated(page, limit);
    const items = await Promise.all(
      result.items.map((post) => mapBlogPostEntity(post, this.blogService)),
    );
    return {
      items,
      pagination: result.pagination,
    };
  }

  @Query(() => BlogPostType, { nullable: true })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.blog.read')
  async adminBlogPost(@Args('id', { type: () => ID }) id: string): Promise<BlogPostType | null> {
    const post = await this.blogService.findByIdAdmin(id);
    if (!post) {
      return null;
    }
    return mapBlogPostEntity(post, this.blogService);
  }

  @Mutation(() => BlogPostType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.blog.write')
  async createBlogPost(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('input') input: CreateBlogPostInput,
    @Context() context?: GraphqlContext,
  ): Promise<BlogPostType> {
    const post = await this.blogService.create(input);
    const action =
      post.status === BlogPostStatus.PUBLISHED
        ? AuditAction.BLOG_POST_PUBLISHED
        : AuditAction.BLOG_POST_CREATED;
    await this.logBlogAudit({
      adminId,
      adminEmail,
      action,
      resourceId: post.id,
      context,
    });
    return mapBlogPostEntity(post, this.blogService);
  }

  @Mutation(() => BlogPostType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.blog.write')
  async updateBlogPost(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateBlogPostInput,
    @Context() context?: GraphqlContext,
  ): Promise<BlogPostType> {
    const before = await this.blogService.findByIdAdmin(id);
    const post = await this.blogService.update(id, input);

    await this.logBlogAudit({
      adminId,
      adminEmail,
      action: AuditAction.BLOG_POST_UPDATED,
      resourceId: post.id,
      context,
    });

    if (
      before &&
      before.status !== BlogPostStatus.PUBLISHED &&
      post.status === BlogPostStatus.PUBLISHED
    ) {
      await this.logBlogAudit({
        adminId,
        adminEmail,
        action: AuditAction.BLOG_POST_PUBLISHED,
        resourceId: post.id,
        context,
      });
    } else if (
      before &&
      before.status === BlogPostStatus.PUBLISHED &&
      post.status === BlogPostStatus.DRAFT
    ) {
      await this.logBlogAudit({
        adminId,
        adminEmail,
        action: AuditAction.BLOG_POST_UNPUBLISHED,
        resourceId: post.id,
        context,
      });
    }

    return mapBlogPostEntity(post, this.blogService);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.blog.write')
  async deleteBlogPost(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('id', { type: () => ID }) id: string,
    @Context() context?: GraphqlContext,
  ): Promise<boolean> {
    await this.blogService.softDelete(id);
    await this.logBlogAudit({
      adminId,
      adminEmail,
      action: AuditAction.BLOG_POST_DELETED,
      resourceId: id,
      context,
    });
    return true;
  }

  private async logBlogAudit(options: {
    adminId: string;
    adminEmail: string | undefined;
    action: (typeof AuditAction)[keyof typeof AuditAction];
    resourceId: string;
    context?: GraphqlContext;
  }): Promise<void> {
    const { ipAddress, requestId } = getAuditRequestContext(options.context?.req);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: options.adminId,
      actorLabel: options.adminEmail ?? null,
      action: options.action,
      resourceType: AuditResourceType.BLOG,
      resourceId: options.resourceId,
      ipAddress,
      requestId,
    });
  }
}
