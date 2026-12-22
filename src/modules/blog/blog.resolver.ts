import { UseGuards } from '@nestjs/common';
import { Args, Context, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Public, Roles, CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { BlogPost, BlogPostStatus } from '../../database/entities/blog-post.entity';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';
import { BlogService } from './blog.service';
import { CreateBlogPostInput, UpdateBlogPostInput } from './blog.inputs';
import { BlogPostConnection, BlogPostType } from './blog.types';

function mapBlogPost(post: BlogPost): BlogPostType {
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
    return {
      items: result.items.map(mapBlogPost),
      pagination: result.pagination,
    };
  }

  @Query(() => BlogPostType, { nullable: true })
  @Public()
  async blogPostBySlug(@Args('slug') slug: string): Promise<BlogPostType | null> {
    const post = await this.blogService.findPublishedBySlug(slug);
    return post ? mapBlogPost(post) : null;
  }

  @Query(() => [BlogPostType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async adminBlogPosts(): Promise<BlogPostType[]> {
    const posts = await this.blogService.findAllAdmin();
    return posts.map(mapBlogPost);
  }

  @Query(() => BlogPostType, { nullable: true })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async adminBlogPost(@Args('id', { type: () => ID }) id: string): Promise<BlogPostType | null> {
    const post = await this.blogService.findByIdAdmin(id);
    return post ? mapBlogPost(post) : null;
  }

  @Mutation(() => BlogPostType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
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
    return mapBlogPost(post);
  }

  @Mutation(() => BlogPostType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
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

    return mapBlogPost(post);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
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
