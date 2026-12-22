import { Field, GraphQLISODateTime, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { BlogPostStatus } from '../../database/entities/blog-post.entity';
import { PaginationMeta } from '../../graphql/models/types';

registerEnumType(BlogPostStatus, { name: 'BlogPostStatus' });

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
}

@ObjectType()
export class BlogPostConnection {
  @Field(() => [BlogPostType])
  items!: BlogPostType[];

  @Field(() => PaginationMeta)
  pagination!: PaginationMeta;
}
