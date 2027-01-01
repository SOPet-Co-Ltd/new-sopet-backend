import { Field, GraphQLISODateTime, ObjectType, registerEnumType } from '@nestjs/graphql';
import { BlogPostStatus } from '../../database/entities/blog-post.entity';
import { PaginationMeta } from '../../graphql/models/types';

registerEnumType(BlogPostStatus, { name: 'BlogPostStatus' });

export enum BlogRelatedLinkKind {
  BLOG = 'blog',
  PRODUCT = 'product',
}

registerEnumType(BlogRelatedLinkKind, { name: 'BlogRelatedLinkKind' });

@ObjectType()
export class BlogFaqType {
  @Field()
  question!: string;

  @Field()
  answer!: string;
}

@ObjectType()
export class BlogRelatedLinkRefType {
  @Field(() => BlogRelatedLinkKind)
  type!: BlogRelatedLinkKind;

  @Field()
  targetId!: string;
}

@ObjectType()
export class BlogResolvedRelatedLinkType {
  @Field(() => BlogRelatedLinkKind)
  type!: BlogRelatedLinkKind;

  @Field()
  title!: string;

  @Field()
  href!: string;
}

@ObjectType()
export class BlogPostType {
  @Field()
  id!: string;

  @Field()
  title!: string;

  @Field()
  slug!: string;

  @Field()
  excerpt!: string;

  @Field()
  bodyMarkdown!: string;

  @Field(() => String, { nullable: true })
  coverImageUrl!: string | null;

  @Field(() => BlogPostStatus)
  status!: BlogPostStatus;

  @Field(() => GraphQLISODateTime, { nullable: true })
  publishedAt!: Date | null;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;

  @Field(() => GraphQLISODateTime)
  updatedAt!: Date;

  @Field(() => [String])
  tags!: string[];

  @Field(() => [String])
  autoTags!: string[];

  @Field()
  authorName!: string;

  @Field(() => String, { nullable: true })
  seoTitle!: string | null;

  @Field(() => String, { nullable: true })
  seoDescription!: string | null;

  @Field(() => [BlogFaqType])
  faqs!: BlogFaqType[];

  @Field(() => String, { nullable: true })
  customJsonLd!: string | null;

  @Field(() => [BlogRelatedLinkRefType])
  relatedLinkRefs!: BlogRelatedLinkRefType[];

  @Field(() => [BlogResolvedRelatedLinkType])
  relatedLinks!: BlogResolvedRelatedLinkType[];
}

@ObjectType()
export class BlogPostConnection {
  @Field(() => [BlogPostType])
  items!: BlogPostType[];

  @Field(() => PaginationMeta)
  pagination!: PaginationMeta;
}
