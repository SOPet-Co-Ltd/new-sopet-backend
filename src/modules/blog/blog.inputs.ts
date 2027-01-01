import { Field, InputType, Int } from '@nestjs/graphql';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BlogPostStatus } from '../../database/entities/blog-post.entity';
import {
  MAX_BLOG_FAQ_ANSWER_LENGTH,
  MAX_BLOG_FAQ_ITEMS,
  MAX_BLOG_FAQ_QUESTION_LENGTH,
  MAX_BLOG_MANUAL_TAGS,
  MAX_BLOG_RELATED_LINKS,
  MAX_BLOG_SEO_DESCRIPTION_LENGTH,
  MAX_BLOG_SEO_TITLE_LENGTH,
  MAX_BLOG_TAG_LENGTH,
} from './blog-seo.util';

@InputType()
export class BlogFaqInput {
  @Field()
  @IsString()
  @IsNotEmpty()
  @Length(1, MAX_BLOG_FAQ_QUESTION_LENGTH)
  question!: string;

  @Field()
  @IsString()
  @IsNotEmpty()
  @Length(1, MAX_BLOG_FAQ_ANSWER_LENGTH)
  answer!: string;
}

@InputType()
export class BlogRelatedLinkInput {
  @Field()
  @IsIn(['blog', 'product'])
  type!: 'blog' | 'product';

  @Field()
  @IsUUID()
  targetId!: string;
}

@InputType()
export class CreateBlogPostInput {
  @Field()
  @IsString()
  @IsNotEmpty()
  @Length(1, 255)
  title!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  slug?: string;

  @Field()
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  excerpt!: string;

  @Field()
  @IsString()
  @IsNotEmpty()
  bodyMarkdown!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  coverImageUrl?: string | null;

  @Field(() => BlogPostStatus, { nullable: true })
  @IsOptional()
  @IsEnum(BlogPostStatus)
  status?: BlogPostStatus;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_BLOG_MANUAL_TAGS)
  @IsString({ each: true })
  @Length(1, MAX_BLOG_TAG_LENGTH, { each: true })
  tags?: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, MAX_BLOG_SEO_TITLE_LENGTH)
  seoTitle?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, MAX_BLOG_SEO_DESCRIPTION_LENGTH)
  seoDescription?: string | null;

  @Field(() => [BlogFaqInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_BLOG_FAQ_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => BlogFaqInput)
  faqs?: BlogFaqInput[];

  @Field(() => [BlogRelatedLinkInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_BLOG_RELATED_LINKS)
  @ValidateNested({ each: true })
  @Type(() => BlogRelatedLinkInput)
  relatedLinkRefs?: BlogRelatedLinkInput[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  customJsonLd?: string | null;
}

@InputType()
export class UpdateBlogPostInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  title?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  slug?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  excerpt?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  bodyMarkdown?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  coverImageUrl?: string | null;

  @Field(() => BlogPostStatus, { nullable: true })
  @IsOptional()
  @IsEnum(BlogPostStatus)
  status?: BlogPostStatus;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_BLOG_MANUAL_TAGS)
  @IsString({ each: true })
  @Length(1, MAX_BLOG_TAG_LENGTH, { each: true })
  tags?: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, MAX_BLOG_SEO_TITLE_LENGTH)
  seoTitle?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, MAX_BLOG_SEO_DESCRIPTION_LENGTH)
  seoDescription?: string | null;

  @Field(() => [BlogFaqInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_BLOG_FAQ_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => BlogFaqInput)
  faqs?: BlogFaqInput[];

  @Field(() => [BlogRelatedLinkInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_BLOG_RELATED_LINKS)
  @ValidateNested({ each: true })
  @Type(() => BlogRelatedLinkInput)
  relatedLinkRefs?: BlogRelatedLinkInput[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  customJsonLd?: string | null;
}

@InputType()
export class BlogPostsQueryInput {
  @Field(() => Int, { nullable: true, defaultValue: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @Field(() => Int, { nullable: true, defaultValue: 12 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
